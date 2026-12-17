/**
 * Driver — the code behind the two options Craft Anything runs after a build:
 *
 *   --screenshot <file>   start normally, draw 120 frames, hand back a PNG, exit
 *   --self-test <file>    play the core loop with scripted input and report each step
 *
 * run.mjs is the program that takes those arguments: it serves dist/, starts a headless
 * Chrome and calls the page with ?driver=screenshot or ?driver=selftest. The page then
 * steps the real Phaser loop by hand (game.loop.step) so a run is frame-exact instead of
 * depending on how fast the machine paints.
 */
import type Phaser from 'phaser';
import { gameContext } from './context';
import { saveSystem } from '../systems/SaveSystem';
import { defaultSave } from '../systems/SaveSystem';
import { FarmStore } from '../systems/FarmStore';
import type { FarmScene } from '../scenes/FarmScene';
import type { ReviewScene } from '../scenes/ReviewScene';
import type { HarvestScene } from '../scenes/HarvestScene';
import type { OverlayScene } from '../scenes/OverlayScene';
import { RULES } from '../systems/rules';
import { KNOWLEDGE_CARDS } from '../data/knowledgeCards';
import { levelFor, plantMastery } from '../systems/Progression';
import { SUBJECTS } from '../data/subjects';
import type { ReviewLogEntry, Subject } from '../systems/types';
import { postReport, postScreenshot, pageErrors } from './report';

declare global {
  interface Window {
    __FARM_READY__?: boolean;
    __FARM_RESULT__?: string;
    __FARM_ERROR__?: string;
  }
}

interface Stepper {
  game: Phaser.Game;
  /** Advance the real game loop by n frames of ~16.7 ms. */
  frames(n: number): void;
  /** Wall-clock wait (real timers used by React/CSS, not the game). */
  wait(ms: number): Promise<void>;
  /** Let queued scene operations run (scene.start is processed on the next step). */
  settle(frames?: number): void;
}

function makeStepper(game: Phaser.Game): Stepper {
  const loop = game.loop;
  // Take the clock away from requestAnimationFrame so frames are ours to count.
  loop.stop();
  let t = performance.now();
  const frames = (n: number) => {
    for (let i = 0; i < n; i++) {
      t += 1000 / 60;
      // Call the game's own step, not the time step's: the bootstrap installs its callback
      // on the first real animation frame, so loop.step alone would never reach the scenes.
      game.step(t, 1000 / 60);
    }
  };
  return {
    game,
    frames,
    wait: (ms: number) => new Promise<void>((res) => setTimeout(res, ms)),
    settle: (n = 3) => frames(n),
  };
}

function activeSceneKey(game: Phaser.Game): string {
  const scenes = game.scene.getScenes(true) as Phaser.Scene[];
  const top = scenes[scenes.length - 1];
  return top ? top.scene.key : 'none';
}

/** Step until the scene with `key` is running (or give up after `max` frames). */
function untilScene(s: Stepper, key: string, max = 240): boolean {
  const running = () => ((s.game.scene.getScene(key) as Phaser.Scene | null)?.scene.isActive() ?? false);
  for (let i = 0; i < max; i++) {
    if (running()) return true;
    s.frames(1);
  }
  return running();
}

/** Step game frames until the predicate holds (bounded), so timers and tweens can finish. */
function until(s: Stepper, pred: () => boolean, max = 300): boolean {
  for (let i = 0; i < max; i++) {
    if (pred()) return true;
    s.frames(1);
  }
  return pred();
}

function typeKey(key: string, down: boolean): void {
  const code = key === 'ArrowRight' ? 39 : key === 'ArrowLeft' ? 37 : key === 'ArrowUp' ? 38 : key === 'ArrowDown' ? 40 : 32;
  const ev = new KeyboardEvent(down ? 'keydown' : 'keyup', { key, code: key, keyCode: code, which: code, bubbles: true });
  window.dispatchEvent(ev);
  document.dispatchEvent(ev);
}

// --- screenshot ---------------------------------------------------------------

export async function runScreenshot(game: Phaser.Game): Promise<void> {
  const s = makeStepper(game);
  // Start from a clean first-run save so the picture is the same every time.
  saveSystem.clear();
  gameContext.store = new FarmStore(defaultSave());
  game.scene.getScenes(false).forEach((sc) => {
    if (sc.scene.isActive()) sc.scene.restart();
  });
  s.frames(4);

  // A player's first minute: read the intro, press its button, plant the first knowledge point.
  if (activeSceneKey(game) === 'Overlay') {
    // Leave the intro by clicking its own 「开始种地」 button, exactly as a player would, so the
    // screenshot path exercises real pointer input on a dialog too (not just the HUD).
    tapCanvas(game.canvas, 400, 460);
    for (let i = 0; i < 120 && activeSceneKey(game) === 'Overlay'; i++) s.frames(1);
    gameContext.backToFarm();
    s.frames(4);
    const farm = gameContext.scene<FarmScene>('Farm');
    const empty = gameContext.store.farm.plots.findIndex((p) => p === null);
    const first = KNOWLEDGE_CARDS[0];
    if (farm && empty >= 0) {
      const res = gameContext.store.plant(empty, first.id);
      farm.toast(res.message);
    }
    farm?.toast('种下啦！明天记得来浇水哦。');
  }

  // Draw the rest of the 120 frames, so tweens and the toast settle into their real place.
  s.frames(120);
  const ink = inkOf(game.canvas);
  game.canvas.toDataURL('image/png'); // force a fresh paint into the backing store
  await postScreenshot(game.canvas, 120, ink.ink);
  window.__FARM_READY__ = true;
}

// --- self-test ----------------------------------------------------------------

interface StepResult {
  step: string;
  passed: boolean;
  detail: string;
}

interface SelfTestReport {
  version: number;
  steps: StepResult[];
  canvas?: { ink: number; colors: number; width: number; height: number };
  scenes?: string[];
  errors?: string[];
  log?: string[];
}

const results: StepResult[] = [];
function check(step: string, passed: boolean, detail: string): void {
  results.push({ step, passed, detail });
}

const report: SelfTestReport = { version: 1, steps: results };

function finish(game?: Phaser.Game): void {
  if (game) {
    const c = inkOf(game.canvas);
    report.canvas = { ...c, width: game.canvas.width, height: game.canvas.height };
    report.scenes = (game.scene.getScenes(false) as Phaser.Scene[]).map(
      (s) => `${s.scene.key}:${s.scene.isActive() ? 'active' : s.scene.isPaused() ? 'paused' : s.scene.isSleeping() ? 'sleeping' : 'stopped'}`,
    );
  }
  report.errors = [...pageErrors];
  report.log = gameContext.log.map((l) => `${l.t}: ${l.message}`);
  const text = JSON.stringify(report);
  window.__FARM_RESULT__ = text;
  void postReport(report, window.__FARM_ERROR__).then(() => {
    window.__FARM_READY__ = true;
  });
}

export async function runSelfTest(game: Phaser.Game): Promise<void> {
  const s = makeStepper(game);
  try {
    // A clean, first-day farm: exactly what a new student gets.
    saveSystem.clear();
    const store: FarmStore = new FarmStore(defaultSave());
    gameContext.store = store;
    game.scene.getScenes(false).forEach((sc) => {
      if (sc.scene.isActive()) sc.scene.restart();
    });
    untilScene(s, 'Farm');
    // 0) intro — the very first screen is a dialog. Leave it by clicking its own button, so the
    //    check proves a real pointer reaches buttons drawn inside an overlay (not just the HUD).
    let introDetail = 'no intro card appeared (seenIntro was already set)';
    let introOk = true;
    if (activeSceneKey(game) === 'Overlay') {
      const isIntro = gameContext.scene<OverlayScene>('Overlay')?.overlayId === 'intro';
      s.frames(2);
      // The card's own 「开始种地 ▸」 button sits at (400, 460) in game coordinates.
      const tapped = tapCanvas(game.canvas, 400, 460);
      let reachedSeedBag = false;
      if (tapped) {
        for (let i = 0; i < 180; i++) {
          const o = gameContext.scene<OverlayScene>('Overlay');
          if (o?.scene.isActive() && o.overlayId === 'seedbag') {
            reachedSeedBag = true;
            break;
          }
          s.frames(1);
        }
      }
      // Whatever happened, get back to the farm so the rest of the script can run.
      gameContext.backToFarm();
      untilScene(s, 'Farm');
      introOk = isIntro && reachedSeedBag;
      introDetail = `the opening card was the intro: ${isIntro}; one pointer down/up at (400, 460) on its 「开始种地」 button opened the seed bag: ${reachedSeedBag}`;
    }
    s.frames(3);

    const farm = gameContext.scene<FarmScene>('Farm')!;
    if (!farm) throw new Error('the farm scene never started');

    // 1) move — arrow keys, measured against the player's own position.
    const before = farm.farmerPosition();
    typeKey('ArrowLeft', true);
    s.frames(50);
    typeKey('ArrowLeft', false);
    s.frames(2);
    const afterLeft = farm.farmerPosition();
    typeKey('ArrowRight', true);
    s.frames(30);
    typeKey('ArrowRight', false);
    s.frames(2);
    const after = farm.farmerPosition();
    const walked = Math.hypot(after.x - before.x, after.y - before.y);
    const walkedLeft = Math.hypot(afterLeft.x - before.x, afterLeft.y - before.y);
    check(
      'move',
      walkedLeft > 40 && walked > 20,
      `held ← for 50 frames and moved ${walkedLeft.toFixed(1)} px, then → for 30 frames (net ${walked.toFixed(1)} px); the farmer now stands at ${after.x.toFixed(0)},${after.y.toFixed(0)}`,
    );

    // 0b) intro — put the result of the opening-dialog tap into the report.
    check('intro', introOk, introDetail);

    // 2) plant — the seed bag action, costing a seed and scheduling tomorrow.
    const seedsBefore = store.farm.seeds;
    const plotIndex = store.farm.plots.findIndex((p) => p === null);
    const knowledge = KNOWLEDGE_CARDS[0];
    const plant = store.plant(plotIndex, knowledge.id);
    s.frames(2);
    const card = store.data.cards[knowledge.id];
    const dueTomorrow = !!card && card.interval === 0 && card.reps === 0;
    check(
      'plant',
      plant.ok && store.farm.seeds === seedsBefore - 1 && dueTomorrow && store.plotAt(plotIndex) !== null,
      `planted “${knowledge.topic}” in plot ${plotIndex + 1}: seeds ${seedsBefore}→${store.farm.seeds}, stage 0 (seed), first review due ${card?.due} (interval ${card?.interval}, reps ${card?.reps})`,
    );

    // Helper: sleep until the plot is due, then open it and answer through the real scenes.
    const water = async (answer: 'right' | 'wrong'): Promise<{ ok: boolean; detail: string }> => {
      let days = 0;
      while (store.needAt(plotIndex) !== 'water' && days < 40) {
        store.sleep();
        days++;
      }
      const need = store.needAt(plotIndex);
      const acted = farm.actOnPlot(plotIndex);
      const opened = untilScene(s, 'Review');
      if (!opened) return { ok: false, detail: `the review did not open (needed ${need}, acted ${acted}, ${days} nights)` };
      const review = gameContext.scene<ReviewScene>('Review')!;
      s.frames(2);
      const q = review.currentQuestion;
      const answerText = answer === 'right' ? q.answer : '999';
      review.typeAnswer(answerText);
      s.frames(1);
      review.submit();
      s.frames(4);
      const ok = untilScene(s, 'Farm', 200);
      return { ok, detail: `“${q.question}” answered ${answerText}${answer === 'right' ? '' : ' (deliberately wrong)'} after ${days} night(s); back on the farm: ${ok}` };
    };

    // 3) act — water once for real: the crop must grow and the card must be rescheduled.
    const act1 = await water('right');
    const card1 = store.data.cards[knowledge.id];
    const plot1 = store.plotAt(plotIndex)!;
    check(
      'act',
      act1.ok && card1.reps === 1 && card1.interval === 1 && plot1.cropStage === 1,
      `${act1.detail}; reps ${card1.reps}, interval ${card1.interval} d, stage ${plot1.cropStage} (sprout)`,
    );

    // 4) bug — a wrong answer stops the crop, shows a bug, and correcting clears it.
    const bug1 = await water('wrong');
    const plotBug = store.plotAt(plotIndex)!;
    const repsBefore = store.data.cards[knowledge.id].reps;
    const hadBug = plotBug.hasBug && store.needAt(plotIndex) === 'bug';
    // Correct it: the plot now opens the correction view.
    const opened2 = farm.actOnPlot(plotIndex);
    untilScene(s, 'Review');
    const review2 = gameContext.scene<ReviewScene>('Review');
    let corrected = false;
    if (review2) {
      const q2 = review2.currentQuestion;
      review2.typeAnswer(q2.answer);
      s.frames(1);
      review2.submit();
      s.frames(4);
      untilScene(s, 'Farm', 200);
      corrected = !store.plotAt(plotIndex)!.hasBug;
    }
    check(
      'bug',
      bug1.ok && hadBug && corrected && store.data.cards[knowledge.id].reps === repsBefore,
      `${bug1.detail}; bug shown: ${hadBug}; corrected via the same plot (${opened2}): bug gone ${corrected}; reps stayed ${repsBefore} and stage ${store.plotAt(plotIndex)!.cropStage} (the crop never dies)`,
    );

    // 5) grow — two more due reviews: 1 day → 3 days → interval × ease.
    //    Ease by now: 2.5 +0.1 (good) −0.2 (the deliberate miss) +0.1 +0.1 = 2.6.
    const expectEase = RULES.easeStart + RULES.goodEaseDelta * 3 - RULES.forgotEaseDelta;
    const act2 = await water('right');
    const intervalAfter3 = store.data.cards[knowledge.id].interval;
    const act3 = await water('right');
    const c3 = store.data.cards[knowledge.id];
    const plot3 = store.plotAt(plotIndex)!;
    const easeOk = Math.abs(c3.ease - expectEase) < 1e-6;
    const expectNext = Math.round(RULES.goodSecondInterval * expectEase);
    check(
      'grow',
      act2.ok && act3.ok && c3.reps === 3 && intervalAfter3 === RULES.goodSecondInterval && c3.interval === expectNext && easeOk && plot3.cropStage === RULES.stageRipe,
      `reviews 2 and 3 at due dates: interval ${intervalAfter3} d then ${c3.interval} d (=${RULES.goodSecondInterval}×${expectEase.toFixed(1)}), ease ${c3.ease} (2.5 +0.1 good, −0.2 miss, +0.1, +0.1), reps ${c3.reps}, stage ${plot3.cropStage} (ripe)`,
    );

    // 6) harvest — the 3-question quiz, with one wrong answer turned into a correction.
    const coinsBefore = store.farm.coins;
    const seedsBeforeH = store.farm.seeds;
    const harvestOpened = store.needAt(plotIndex) === 'harvest' && farm.actOnPlot(plotIndex);
    const harvestSceneUp = untilScene(s, 'Harvest');
    let quizDetail = 'harvest scene did not open';
    let harvested = false;
    if (harvestSceneUp) {
      const hv = gameContext.scene<HarvestScene>('Harvest')!;
      s.frames(2);
      let asked = 0;
      let wrong = false;
      for (let i = 0; i < 12 && !hv.isDone; i++) {
        const q = hv.question;
        // Deliberately miss the second question once, to exercise the correction gate.
        const answer = !wrong && asked === 1 ? '999' : q.answer;
        if (!wrong && asked === 1) wrong = true;
        hv.typeAnswer(answer);
        s.frames(1);
        hv.submit();
        asked += 1;
        s.frames(20);
      }
      untilScene(s, 'Farm', 240);
      harvested = store.farm.plots[plotIndex] === null;
      quizDetail = `${asked} answers submitted (one wrong on purpose), quiz finished ${hv.isDone}, plot cleared ${harvested}`;
    }
    const coinsGain = store.farm.coins - coinsBefore;
    const seedsGain = store.farm.seeds - seedsBeforeH;
    check(
      'harvest',
      harvestOpened && harvestSceneUp && harvested && coinsGain === 50 && seedsGain === 1 && (store.farm.harvests[knowledge.id] ?? 0) === 1,
      `${quizDetail}; coins ${coinsBefore}→${store.farm.coins} (+${coinsGain}), seeds ${seedsBeforeH}→${store.farm.seeds} (+${seedsGain}), harvest recorded ${store.farm.harvests[knowledge.id] ?? 0}×`,
    );

    // 7) shop — spend the coins on a fence.
    const coinsBeforeBuy = store.farm.coins;
    const bought = store.buy('fence');
    s.frames(2);
    check(
      'shop',
      bought.ok && store.farm.coins === coinsBeforeBuy - 40 && store.decorationCount('fence') === 1,
      `bought a fence: coins ${coinsBeforeBuy}→${store.farm.coins}, decorations ${store.farm.decorations.join(',')}`,
    );

    // 8) persist — what localStorage holds must equal what the farm shows.
    const reloaded = saveSystem.load();
    const same =
      reloaded.farms.math.coins === store.farm.coins &&
      reloaded.farms.math.seeds === store.farm.seeds &&
      reloaded.farms.math.decorations.join(',') === store.farm.decorations.join(',') &&
      JSON.stringify(reloaded.cards) === JSON.stringify(store.data.cards) &&
      reloaded.dayOffset === store.data.dayOffset;
    check(
      'persist',
      same && saveSystem.persistent,
      `read back from localStorage (${saveSystem.persistent ? 'available' : 'unavailable, memory only'}): coins ${reloaded.farms.math.coins}, seeds ${reloaded.farms.math.seeds}, decorations ${reloaded.farms.math.decorations.length}, cards ${Object.keys(reloaded.cards).length}, day ${reloaded.dayOffset + 1} — matches the live farm ${same}`,
    );

    // 9) hud — the numbers on screen are the state's numbers, and the canvas is painted.
    const hud = farm.hudText;
    const hudOk =
      hud.coins === String(store.farm.coins) &&
      hud.seeds === String(store.farm.seeds) &&
      hud.day === `第 ${store.dayNumber} 天` &&
      hud.todo.length > 0;
    const painted = await canvasInk(game);
    check(
      'hud',
      hudOk && painted.ink > 0.05,
      `HUD reads coins “${hud.coins}”, seeds “${hud.seeds}”, day “${hud.day}”, status “${hud.todo}”; canvas ${(painted.ink * 100).toFixed(0)}% non-background pixels across ${painted.colors} colours`,
    );
    // 10) tap — a real DOM pointer event on the 小商店 button opens the shop (mouse and touch).
    gameContext.backToFarm();
    s.frames(2);
    const shopBtn = { x: 250, y: 566 };
    const openedByTap = tapCanvas(game.canvas, shopBtn.x, shopBtn.y);
    const shopUp = openedByTap ? untilScene(s, 'Overlay', 60) : false;
    const shopScene = shopUp ? gameContext.scene<OverlayScene>('Overlay') : undefined;
    const shopId = shopScene?.overlayId;
    if (shopUp) {
      gameContext.backToFarm();
      s.frames(2);
    }
    check(
      'tap',
      openedByTap && shopUp && shopId === 'shop',
      openedByTap && shopUp ? `pointer down/up at (${shopBtn.x}, ${shopBtn.y}) opened “${shopId}”` : `a pointer at (${shopBtn.x}, ${shopBtn.y}) did not open the shop (children ${String(openedByTap)}, scene ${shopUp})`,
    );

    // 11) card — the deepest case: a row inside the seed bag opens a knowledge card, and the
    //     card's own button works too. A player must be able to press buttons drawn inside a
    //     dialog, not only the HUD.
    let cardDetail = 'the seed bag could not be opened to test a row';
    let cardOk = false;
    gameContext.backToFarm();
    s.frames(1);
    gameContext.openOverlay('seedbag');
    const bagUp = untilScene(s, 'Overlay', 60);
    s.frames(2);
    const bagScene = gameContext.scene<OverlayScene>('Overlay');
    const isBag = bagScene?.overlayId === 'seedbag';
    // First row's button centre, from OverlayScene.renderSeedBag(): x = 140 + 130, y = 160.
    const rowTap = tapCanvas(game.canvas, 270, 160);
    let cardShown = false;
    for (let i = 0; i < 60 && rowTap; i++) {
      s.frames(1);
      const o = gameContext.scene<OverlayScene>('Overlay');
      if (o?.scene.isActive() && o.overlayId === 'seedbag' && o.cardVisible) {
        cardShown = true;
        break;
      }
    }
    // Let a frame or two pass, so the next pointer burst is a fresh press rather than being
    // swallowed by the same input queue.
    s.frames(4);
    // 「换一个知识点」 at (400, 470) must come back to the list.
    const backTap = cardShown ? tapCanvas(game.canvas, 400, 470) : false;
    let backToList = false;
    for (let i = 0; i < 60 && backTap; i++) {
      s.frames(1);
      if (!gameContext.scene<OverlayScene>('Overlay')?.cardVisible) {
        backToList = true;
        break;
      }
    }
    cardOk = bagUp && isBag && rowTap && cardShown && backToList;
    cardDetail = `seed bag open: ${isBag}; pointer down/up at (270, 160) on the first knowledge row opened a card: ${cardShown}; its 「换一个知识点」 button went back to the list: ${backToList}`;
    gameContext.backToFarm();
    s.frames(1);
    check('card', cardOk, cardDetail);

    // 12) seed — the shop sells seeds too, so 「种子不能购买吗」 has an answer. A real pointer
    //     on the shop's first 购买 button must spend coins and put a seed in the bag.
    gameContext.backToFarm();
    s.frames(4);
    gameContext.openOverlay('shop');
    const shopOpen = untilScene(s, 'Overlay', 60);
    s.frames(2);
    const shopForSeed = gameContext.scene<OverlayScene>('Overlay');
    const coinsBeforeSeed = store.farm.coins;
    const seedsBeforeSeed = store.farm.seeds;
    // First row's 购买 button, from OverlayScene.renderShop(): y = 162 + 0 * 68, x = 610.
    const seedTap = shopOpen && shopForSeed?.overlayId === 'shop' ? tapCanvas(game.canvas, 610, 162) : false;
    let seedBought = false;
    for (let i = 0; i < 60 && seedTap; i++) {
      s.frames(1);
      if (store.farm.seeds === seedsBeforeSeed + 1) {
        seedBought = true;
        break;
      }
    }
    const seedSpend = store.farm.coins - coinsBeforeSeed;
    // And the same purchase must be refused, not silently swallowed, when coins are short.
    const savedCoins = store.farm.coins;
    store.farm.coins = RULES.seedPrice - 1;
    const refused = store.buy('seed');
    store.farm.coins = savedCoins;
    const seedOk = shopOpen && seedTap && seedBought && seedSpend === -RULES.seedPrice && !refused.ok;
    gameContext.backToFarm();
    s.frames(2);
    check(
      'seed',
      seedOk,
      `shop open: ${shopForSeed?.overlayId}; pointer down/up at (610, 162) on 「一颗种子」: seeds ${seedsBeforeSeed}→${store.farm.seeds}, coins ${coinsBeforeSeed}→${store.farm.coins} (${seedSpend}); with only ${RULES.seedPrice - 1} coins the same purchase is refused: ${!refused.ok} (“${refused.message}”)`,
    );

    // 13) cultivate — one farm per subject (§3.1), and a knowledge point belongs to its own
    //     subject's farm only: the same card cannot be sown twice, nor across subjects.
    gameContext.backToFarm();
    s.frames(2);
    const mathCardId = KNOWLEDGE_CARDS.find((c) => c.subject === 'math')?.id ?? '';
    const beforeSubjects = store.farms.length;
    const english = store.cultivate('english');
    const englishFarms = store.farms.length;
    const englishCoins = store.farm.coins;
    // Interviewing the same subject twice must not create a second farm or reset the first.
    const englishAgain = store.cultivate('english');
    const switchToEnglish = store.enter('english');
    const crossSubject = store.plant(0, mathCardId);
    const englishCard = store.cards()[0];
    store.farm.seeds = 3;
    const plantEnglish = englishCard ? store.plant(0, englishCard.id) : { ok: false, message: 'no card' };
    const dupSame = englishCard ? store.plant(1, englishCard.id) : { ok: false, message: 'no card' };
    store.enter('math');
    const backHome = store.farm === store.data.farms.math;
    const cultivateOk =
      beforeSubjects === 1 &&
      english.ok &&
      englishFarms === 2 &&
      englishAgain.ok &&
      store.farms.length === 2 &&
      store.data.farms.english.coins === englishCoins &&
      switchToEnglish.ok &&
      !crossSubject.ok &&
      plantEnglish.ok &&
      !dupSame.ok &&
      backHome;
    check(
      'cultivate',
      cultivateOk,
      `farms ${beforeSubjects}→${englishFarms}; 开垦英语农场 ${english.ok}; 再开一次 keeps one farm ${store.farms.length === 2} and its coins (${englishCoins}) (“${englishAgain.message}”); a maths card (${mathCardId}) in the English farm refused ${!crossSubject.ok} (“${crossSubject.message}”); plant ${englishCard?.id ?? '—'} ${plantEnglish.ok}; the same point twice refused ${!dupSame.ok} (“${dupSame.message}”); back on the maths farm ${backHome}`,
    );

    // 14) level — the 1-12 table comes from rules.ts and is applied by score, and mastery
    //     caps at RULES.masteryRepCap reps so an old plant can't carry a farm forever.
    const levelCases = RULES.levelThresholds.map((t, i) => ({ score: t, want: i + 1 }));
    const levelOk =
      levelCases.every((c) => levelFor(c.score).level === c.want) &&
      levelFor(RULES.levelThresholds[RULES.levelThresholds.length - 1] + 5000).level === RULES.levelThresholds.length &&
      levelFor(-1).level === 1;
    const masteryOf = (reps: number) => plantMastery({ interval: 1, ease: RULES.easeStart, reps, due: '2000-01-01', lastQuality: null });
    const mastered = masteryOf(RULES.masteryRepCap + 40);
    const masteryCap = masteryOf(RULES.masteryRepCap);
    check(
      'level',
      levelOk && masteryOf(0) === 0 && Math.abs(mastered - masteryCap) < 1e-9 && mastered > 0,
      `thresholds ${levelCases.map((c) => `${c.score}→Lv.${c.want}`).join(', ')} (top Lv.${RULES.levelThresholds.length}); mastery 0 reps ${masteryOf(0)}, ${RULES.masteryRepCap} reps ${masteryCap.toFixed(2)}, ${RULES.masteryRepCap + 40} reps ${mastered.toFixed(2)} (capped at min(reps,${RULES.masteryRepCap}) × ease / ${RULES.masteryEaseDiv})`,
    );

    // 15) ready — a young save must not be ready, and the panel must say why in words (§5.5),
    //     including the two separate ways to qualify and the parent's part.
    const freshGate = store.readiness;
    // The two new panels must actually draw, not just compute: open each and read its text.
    gameContext.backToFarm();
    s.frames(2);
    gameContext.openOverlay('subjects');
    s.frames(3);
    const subjScene = gameContext.scene<OverlayScene>('Overlay');
    const subjText = textOf(subjScene);
    const subjChars = subjText.length;
    const subjOk = subjScene?.overlayId === 'subjects' && subjText.includes('英语农场') && subjText.includes('开垦新农场');
    gameContext.backToFarm();
    s.frames(2);
    gameContext.openOverlay('comprehensive');
    s.frames(3);
    const gateScene = gameContext.scene<OverlayScene>('Overlay');
    const gateText = textOf(gateScene);
    const gateChars = gateText.length;
    const gateShown = gateScene?.overlayId === 'comprehensive' && gateText.includes('家长') && /Lv\.\d/.test(gateText);
    const readyOk =
      !freshGate.unlocked &&
      freshGate.path === null &&
      !freshGate.checkPassed &&
      freshGate.subjects.length === 2 &&
      freshGate.subjects.every((x) => x.harvested < RULES.unlockHarvested || x.level < RULES.unlockLevel) &&
      freshGate.missing.some((m) => m.includes(`Lv.${RULES.unlockLevel}`)) &&
      freshGate.missing.some((m) => m.includes('家长')) &&
      subjOk &&
      gateShown;
    gameContext.backToFarm();
    s.frames(2);
    check(
      'ready',
      readyOk,
      `综合农场 unlocked ${freshGate.unlocked}; path ${freshGate.path}; ${freshGate.subjects.map((x) => `${x.subject} Lv.${x.level}/${x.harvested}个`).join(', ')}; 还差什么 listed ${freshGate.missing.length} lines; 科目选择器 drew ${subjChars} chars incl. 「英语农场」 ${subjOk}; 准备度面板 drew ${gateText.length} chars with a level and the parent line ${gateShown}`,
    );

    // 16) unlock — the full §5.3 gate: two subjects at Lv.4 with 6 harvested each and 60%
    //     retention, a 5-question check ≥ 80%, then the parent's confirmation. Each step on
    //     its own is refused, so the gate is shown to be a gate and not a formality.
    gameContext.backToFarm();
    s.frames(2);
    /** Fill one subject's farm with harvested knowledge, the way real study would. */
    const stock = (subject: Subject) => {
      store.enter(subject);
      const farm = store.farm;
      farm.harvests = {};
      farm.plots = farm.plots.map(() => null);
      farm.seeds = RULES.unlockHarvested;
      store
        .cards()
        .slice(0, RULES.unlockHarvested)
        .forEach((c, i) => store.plant(i, c.id));
      for (let i = 0; i < RULES.unlockHarvested; i++) {
        const plot = store.farm.plots[i];
        if (!plot) continue;
        plot.cropStage = RULES.stageRipe;
        plot.hasBug = false;
        store.harvest(i);
      }
      // A confident student: sow the same points again and answer every one right, so the
      // mastery term (`min(reps,cap) × ease / 2.5`, doubled) lifts the farm past Lv.4 the way
      // real study would. Harvesting alone only scores 6, which is Lv.2.
      store
        .cards()
        .slice(0, RULES.unlockHarvested)
        .forEach((c, i) => store.plant(i, c.id));
      for (const p of store.farm.plots) {
        if (!p) continue;
        const state = store.data.cards[p.knowledgeId] ?? { interval: 1, ease: RULES.easeStart, reps: 0, due: store.today, lastQuality: null };
        store.data.cards[p.knowledgeId] = { ...state, reps: RULES.masteryRepCap, ease: RULES.easeStart };
      }
      return store.levelOf().level;
    };
    const mathLevel = stock('math');
    const englishLevel = stock('english');
    const farmsStocked = store.farms.map((f) => `${f.subject}=Lv.${store.levelOf(f).level}/${store.harvestedOf(f)}个`).join(', ');
    // 20 due reviews per subject, 16 right → 80%: above the 60% bar, and only the last 20 of
    // each subject's log are counted, so the window itself is exercised.
    const logs: ReviewLogEntry[] = [];
    for (const subject of ['math', 'english'] as Subject[]) {
      for (let i = 0; i < RULES.retentionWindow; i++) {
        logs.push({ knowledgeId: `${subject}-topic-${i}`, day: i, right: i < RULES.retentionWindow - 4 });
      }
    }
    store.data.reviewLog = logs;
    const afterFarms = store.readiness;
    const questions = store.readinessCheck();
    const subjectsInCheck = new Set(questions.map((q) => q.subject)).size;
    const badCheck = store.submitReadinessCheck(1, RULES.readinessQuestions);
    const parentTooSoon = store.confirmAsParent();
    const goodCheck = store.submitReadinessCheck(RULES.readinessQuestions - 1, RULES.readinessQuestions);
    const gateNow = store.readiness;
    const parentOk = store.confirmAsParent();
    const finalGate = store.readiness;
    store.enter('math');
    const unlockOk =
      mathLevel >= RULES.unlockLevel &&
      englishLevel >= RULES.unlockLevel &&
      afterFarms.path === 'main' &&
      questions.length === RULES.readinessQuestions &&
      subjectsInCheck >= 2 &&
      !badCheck.passed &&
      !parentTooSoon.ok &&
      goodCheck.passed &&
      gateNow.checkPassed &&
      parentOk.ok &&
      finalGate.unlocked;
    check(
      'unlock',
      unlockOk,
      `${farmsStocked}; 保持率 ${Math.round((afterFarms.overallRetention ?? 0) * 100)}% over the last ${RULES.retentionWindow} reviews → path ${afterFarms.path}; ${questions.length} questions from ${subjectsInCheck} subjects; 1/${RULES.readinessQuestions} refused ${!badCheck.passed} (“${badCheck.message}”); parent before the check refused ${!parentTooSoon.ok}; ${RULES.readinessQuestions - 1}/${RULES.readinessQuestions} passed ${goodCheck.passed}; parent confirmed ${parentOk.ok}; 综合农场 unlocked ${finalGate.unlocked}`,
    );

    // --- 17) palette — each subject's farm is a different colour on the real canvas ------
    {
      const ctx = game.canvas.getContext('2d')!;
      const at = (x: number, y: number) => {
        const d = ctx.getImageData(x, y, 1, 1).data;
        return `${d[0]},${d[1]},${d[2]}`;
      };
      const shots: Record<string, { ground: string; soil: string; badge: string }> = {};
      for (const info of SUBJECTS) {
        store.enter(info.id);
        s.frames(3);
        // The field at the left edge, a plot's tilled soil, and the badge's colour dot.
        shots[info.id] = { ground: at(20, 320), soil: at(172, 250), badge: at(340, 41) };
      }
      store.enter('math');
      s.frames(3);
      const grounds = new Set(Object.values(shots).map((v) => v.ground));
      const soils = new Set(Object.values(shots).map((v) => v.soil));
      const badges = new Set(Object.values(shots).map((v) => v.badge));
      const distinct =
        grounds.size === SUBJECTS.length && soils.size === SUBJECTS.length && badges.size === SUBJECTS.length;
      check(
        'palette',
        distinct,
        SUBJECTS.map((i) => `${i.farmName} 地面 rgb(${shots[i.id].ground}) 土地 rgb(${shots[i.id].soil}) 徽章 rgb(${shots[i.id].badge})`).join('; ') +
          `; ${grounds.size} distinct ground, ${soils.size} distinct soil, ${badges.size} distinct badge colours of ${SUBJECTS.length} subjects`,
      );
    }
  } catch (err) {
    const stack = err instanceof Error ? (err.stack ?? err.message) : String(err);
    check('harness', false, `the scripted run threw: ${stack.split('\n').slice(0, 4).join(' | ')}`);
    window.__FARM_ERROR__ = stack;
  } finally {
    finish(game);
    window.__FARM_READY__ = true;
  }
}

/** Every bit of text a scene currently shows, for assertions about what was actually drawn. */
function textOf(scene: { children?: { list: unknown[] } } | undefined): string {
  const out: string[] = [];
  const walk = (o: unknown) => {
    const any = o as { text?: unknown; list?: unknown[] };
    if (typeof any?.text === 'string') out.push(any.text);
    if (Array.isArray(any?.list)) any.list.forEach(walk);
  };
  if (scene?.children?.list) scene.children.list.forEach(walk);
  return out.join(' | ');
}

/** How much of the canvas is actually painted (guards against a blank picture). */
function tapCanvas(canvas: HTMLCanvasElement, gx: number, gy: number): boolean {
  // Phaser listens on the canvas and scales by the CSS size, so send events where the CSS
  // pixel really is: the game is 800×600 but shown smaller or larger by the page's CSS.
  const rect = canvas.getBoundingClientRect();
  const scaleX = canvas.width / Math.max(1, rect.width);
  const scaleY = canvas.height / Math.max(1, rect.height);
  const clientX = rect.left + gx / scaleX;
  const clientY = rect.top + gy / scaleY;
  const common = { bubbles: true, cancelable: true, clientX, clientY, button: 0, pointerId: 1, isPrimary: true, pointerType: 'mouse' } as const;
  try {
    canvas.dispatchEvent(new PointerEvent('pointermove', { ...common }));
    canvas.dispatchEvent(new PointerEvent('pointerdown', { ...common }));
    canvas.dispatchEvent(new MouseEvent('mousedown', { ...common }));
    canvas.dispatchEvent(new PointerEvent('pointerup', { ...common }));
    canvas.dispatchEvent(new MouseEvent('mouseup', { ...common }));
    return true;
  } catch {
    return false;
  }
}

function inkOf(canvas: HTMLCanvasElement): { ink: number; colors: number } {
  const ctx = canvas.getContext('2d');
  if (!ctx) return { ink: 0, colors: 0 };
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  const counts = new Map<string, number>();
  for (let i = 0; i < data.length; i += 4 * 7) {
    const key = `${data[i]},${data[i + 1]},${data[i + 2]}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  let top = 0;
  let sampled = 0;
  for (const v of counts.values()) {
    top = Math.max(top, v);
    sampled += v;
  }
  // The single most common colour is the background; everything else was drawn.
  return { ink: sampled ? (sampled - top) / sampled : 0, colors: counts.size };
}

function canvasInk(game: Phaser.Game): Promise<{ ink: number; colors: number }> {
  return Promise.resolve(inkOf(game.canvas));
}
