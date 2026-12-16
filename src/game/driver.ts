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
    const empty = gameContext.store.data.farm.plots.findIndex((p) => p === null);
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
    const seedsBefore = store.data.farm.seeds;
    const plotIndex = store.data.farm.plots.findIndex((p) => p === null);
    const knowledge = KNOWLEDGE_CARDS[0];
    const plant = store.plant(plotIndex, knowledge.id);
    s.frames(2);
    const card = store.data.cards[knowledge.id];
    const dueTomorrow = !!card && card.interval === 0 && card.reps === 0;
    check(
      'plant',
      plant.ok && store.data.farm.seeds === seedsBefore - 1 && dueTomorrow && store.plotAt(plotIndex) !== null,
      `planted “${knowledge.topic}” in plot ${plotIndex + 1}: seeds ${seedsBefore}→${store.data.farm.seeds}, stage 0 (seed), first review due ${card?.due} (interval ${card?.interval}, reps ${card?.reps})`,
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
    const coinsBefore = store.data.farm.coins;
    const seedsBeforeH = store.data.farm.seeds;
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
      harvested = store.data.farm.plots[plotIndex] === null;
      quizDetail = `${asked} answers submitted (one wrong on purpose), quiz finished ${hv.isDone}, plot cleared ${harvested}`;
    }
    const coinsGain = store.data.farm.coins - coinsBefore;
    const seedsGain = store.data.farm.seeds - seedsBeforeH;
    check(
      'harvest',
      harvestOpened && harvestSceneUp && harvested && coinsGain === 50 && seedsGain === 1 && (store.data.farm.harvests[knowledge.id] ?? 0) === 1,
      `${quizDetail}; coins ${coinsBefore}→${store.data.farm.coins} (+${coinsGain}), seeds ${seedsBeforeH}→${store.data.farm.seeds} (+${seedsGain}), harvest recorded ${store.data.farm.harvests[knowledge.id] ?? 0}×`,
    );

    // 7) shop — spend the coins on a fence.
    const coinsBeforeBuy = store.data.farm.coins;
    const bought = store.buy('fence');
    s.frames(2);
    check(
      'shop',
      bought.ok && store.data.farm.coins === coinsBeforeBuy - 40 && store.decorationCount('fence') === 1,
      `bought a fence: coins ${coinsBeforeBuy}→${store.data.farm.coins}, decorations ${store.data.farm.decorations.join(',')}`,
    );

    // 8) persist — what localStorage holds must equal what the farm shows.
    const reloaded = saveSystem.load();
    const same =
      reloaded.farm.coins === store.data.farm.coins &&
      reloaded.farm.seeds === store.data.farm.seeds &&
      reloaded.farm.decorations.join(',') === store.data.farm.decorations.join(',') &&
      JSON.stringify(reloaded.cards) === JSON.stringify(store.data.cards) &&
      reloaded.dayOffset === store.data.dayOffset;
    check(
      'persist',
      same && saveSystem.persistent,
      `read back from localStorage (${saveSystem.persistent ? 'available' : 'unavailable, memory only'}): coins ${reloaded.farm.coins}, seeds ${reloaded.farm.seeds}, decorations ${reloaded.farm.decorations.length}, cards ${Object.keys(reloaded.cards).length}, day ${reloaded.dayOffset + 1} — matches the live farm ${same}`,
    );

    // 9) hud — the numbers on screen are the state's numbers, and the canvas is painted.
    const hud = farm.hudText;
    const hudOk =
      hud.coins === String(store.data.farm.coins) &&
      hud.seeds === String(store.data.farm.seeds) &&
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
    const coinsBeforeSeed = store.data.farm.coins;
    const seedsBeforeSeed = store.data.farm.seeds;
    // First row's 购买 button, from OverlayScene.renderShop(): y = 162 + 0 * 68, x = 610.
    const seedTap = shopOpen && shopForSeed?.overlayId === 'shop' ? tapCanvas(game.canvas, 610, 162) : false;
    let seedBought = false;
    for (let i = 0; i < 60 && seedTap; i++) {
      s.frames(1);
      if (store.data.farm.seeds === seedsBeforeSeed + 1) {
        seedBought = true;
        break;
      }
    }
    const seedSpend = store.data.farm.coins - coinsBeforeSeed;
    // And the same purchase must be refused, not silently swallowed, when coins are short.
    const savedCoins = store.data.farm.coins;
    store.data.farm.coins = RULES.seedPrice - 1;
    const refused = store.buy('seed');
    store.data.farm.coins = savedCoins;
    const seedOk = shopOpen && seedTap && seedBought && seedSpend === -RULES.seedPrice && !refused.ok;
    gameContext.backToFarm();
    s.frames(2);
    check(
      'seed',
      seedOk,
      `shop open: ${shopForSeed?.overlayId}; pointer down/up at (610, 162) on 「一颗种子」: seeds ${seedsBeforeSeed}→${store.data.farm.seeds}, coins ${coinsBeforeSeed}→${store.data.farm.coins} (${seedSpend}); with only ${RULES.seedPrice - 1} coins the same purchase is refused: ${!refused.ok} (“${refused.message}”)`,
    );
  } catch (err) {
    const stack = err instanceof Error ? (err.stack ?? err.message) : String(err);
    check('harness', false, `the scripted run threw: ${stack.split('\n').slice(0, 4).join(' | ')}`);
    window.__FARM_ERROR__ = stack;
  } finally {
    finish(game);
    window.__FARM_READY__ = true;
  }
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
