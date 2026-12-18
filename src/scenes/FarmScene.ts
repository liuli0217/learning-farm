import Phaser from 'phaser';
import type { FarmStore } from '../systems/FarmStore';
import { CARD_BY_ID } from '../data/knowledgeCards';
import { RULES } from '../systems/rules';
import { C, FONT, label, makeButton, HEX } from '../ui/theme';
import { gameContext } from '../game/context';
import { subjectInfo } from '../data/subjects';
import { unlocksForLevel } from '../systems/Progression';

interface PlotView {
  index: number;
  x: number;
  y: number;
  container: Phaser.GameObjects.Container;
  soil: Phaser.GameObjects.Image;
  crop: Phaser.GameObjects.Image;
  badge: Phaser.GameObjects.Container;
  drop: Phaser.GameObjects.Image;
  ripe: Phaser.GameObjects.Image;
  bug: Phaser.GameObjects.Image;
  name: Phaser.GameObjects.Text;
  due: Phaser.GameObjects.Text;
  ring: Phaser.GameObjects.Graphics;
}

const COLUMNS = 3;
const ROWS = 2;
const PLOT_W = 168;
const PLOT_H = 118;
const GAP_X = 34;
const GAP_Y = 40;
const GRID_TOP = 196;
const GRID_LEFT = 400 - (COLUMNS * PLOT_W + (COLUMNS - 1) * GAP_X) / 2;
const BADGE_X = 468;
const BADGE_Y = 17;
const BADGE_W = 132;
const BADGE_H = 48;
const BADGE_CENTER = BADGE_X + BADGE_W / 2;

/**
 * FarmScene: the farm itself. It draws the store and turns clicks and keys into store
 * calls — it holds no rules of its own (request §四.1).
 */
export class FarmScene extends Phaser.Scene {
  private store!: FarmStore;
  private plots: PlotView[] = [];
  private farmer!: Phaser.GameObjects.Image;
  private farmerTarget: { x: number; y: number } | null = null;
  private keys!: Record<string, Phaser.Input.Keyboard.Key>;
  private hud!: {
    coins: Phaser.GameObjects.Text;
    seeds: Phaser.GameObjects.Text;
    day: Phaser.GameObjects.Text;
    todo: Phaser.GameObjects.Text;
    total: Phaser.GameObjects.Text;
    level: Phaser.GameObjects.Text;
  };
  private toastBox!: Phaser.GameObjects.Container;
  private toastText!: Phaser.GameObjects.Text;
  private toastTimer?: Phaser.Time.TimerEvent;
  /** Visible day/night tint: evening after the student sleeps, back to day on the real clock. */
  private nightLayer!: Phaser.GameObjects.Rectangle;
  /** The field itself, repainted whenever the subject changes. */
  private groundGfx!: Phaser.GameObjects.Graphics;
  private badgeGfx!: Phaser.GameObjects.Graphics;
  /** Which subject's palette is on screen right now. */
  private paintedSubject = '';
  private interactedThisFrame = false;
  private habitat!: Phaser.GameObjects.Container;
  private greenhouseBtn?: Phaser.GameObjects.Container;

  constructor() {
    super('Farm');
  }

  create(): void {
    this.store = gameContext.store;
    // A scene instance is reused across restarts, so its own lists must start empty.
    this.plots = [];
    this.farmerTarget = null;
    this.pendingPlot = null;
    this.groundGfx = this.add.graphics();
    this.drawGround();
    this.nightLayer = this.add.rectangle(400, 300, 800, 600, 0x1a2450, 0).setOrigin(0.5).setDepth(60);
    this.paintedSubject = this.store.subject;
    this.drawHud();
    this.buildPlots();
    this.buildDecorations();
    this.buildFarmer();
    this.buildToast();
    this.bindInput();
    this.refreshHud();
    this.showIntroIfNeeded();

    // The store notifies after every action, so the picture always matches the save — even
    // while the farm is paused under a quiz, so the HUD is right the moment it comes back.
    this.unsubscribe?.();
    this.unsubscribe = this.store.onChange(() => {
      this.refreshPlots();
      this.refreshHud();
      this.drawFarm();
    });

    // Coming back from a quiz or a card: catch up on anything missed while paused.
    this.events.on('resume', () => {
      this.refreshPlots();
      this.refreshHud();
      this.drawFarm();
    });

    gameContext.onScene('Farm', this);
    this.events.once('shutdown', () => {
      this.unsubscribe?.();
      this.unsubscribe = undefined;
      gameContext.offScene('Farm');
    });
  }

  private unsubscribe?: () => void;

  // --- drawing -----------------------------------------------------------------

  /**
   * Paint the field in the current subject's palette. The ground is the largest area on
   * screen, so it is what makes 数学 / 英语 / 科学 tell apart at a glance.
   */
  private drawGround(): void {
    const info = subjectInfo(this.store.subject);
    const g = this.groundGfx;
    g.clear();
    this.cameras.main.setBackgroundColor(HEX(info.sky));
    // Sky above the fence.
    g.fillStyle(info.sky, 1);
    g.fillRect(0, 0, RULES.worldWidth, RULES.worldHeight);
    g.fillStyle(info.groundLight, 0.55);
    g.fillRect(0, 112, RULES.worldWidth, 20);
    // The field, then soft bands + tufts so it isn't a flat colour.
    g.fillStyle(info.ground, 1);
    g.fillRect(0, 130, RULES.worldWidth, RULES.worldHeight - 130);
    g.fillStyle(info.groundDark, 0.22);
    for (let y = 148; y < 600; y += 52) g.fillRect(0, y, 800, 22);
    g.fillStyle(info.groundLight, 0.5);
    for (let i = 0; i < 90; i++) {
      const x = (i * 97) % 800;
      const y = 150 + ((i * 61) % 430);
      g.fillTriangle(x, y, x + 4, y - 8, x + 8, y);
    }
    // path at the entrance
    g.fillStyle(0xd8c39b, 0.85);
    g.fillRoundedRect(330, 540, 140, 60, 18);
    g.fillStyle(0xc9b189, 0.55);
    g.fillRoundedRect(340, 552, 120, 36, 14);
    // fence along the top edge of the field
    g.fillStyle(0xb8895c, 1);
    g.fillRect(0, 128, 800, 10);
    g.fillStyle(0xa2743f, 1);
    g.fillRect(0, 150, 800, 8);
    for (let x = 24; x < 800; x += 74) {
      g.fillStyle(0xc49a6c, 1);
      g.fillRoundedRect(x, 120, 14, 46, 4);
      g.fillStyle(0xa2743f, 1);
      g.fillRoundedRect(x + 3, 124, 3, 38, 2);
    }
  }

  /**
   * The level badge doubles as the "which farm am I on" sign: its outline takes the subject's
   * accent and the dot is the farm's ground and flower colours.
   */
  private drawBadge(): void {
    const g = this.badgeGfx;
    if (!g) return;
    const info = subjectInfo(this.store.subject);
    g.clear();
    g.fillStyle(0xffffff, 0.9);
    g.fillRoundedRect(BADGE_X, BADGE_Y, BADGE_W, BADGE_H, 12);
    g.lineStyle(3, info.accent, 0.9);
    g.strokeRoundedRect(BADGE_X, BADGE_Y, BADGE_W, BADGE_H, 12);
    g.fillStyle(info.ground, 1);
    g.fillCircle(BADGE_X + 18, BADGE_Y + 24, 8);
    g.fillStyle(info.petal, 1);
    g.fillCircle(BADGE_X + 18, BADGE_Y + 24, 4);
  }

  private drawHud(): void {
    // Top bar: coins, seeds, day — the information the student checks first.
    const bar = this.add.graphics().setDepth(50);
    bar.fillStyle(C.cream, 0.96);
    bar.fillRoundedRect(12, 10, 776, 62, 16);
    bar.lineStyle(2, C.creamEdge, 1);
    bar.strokeRoundedRect(12, 10, 776, 62, 16);

    this.add.image(44, 41, 'coin').setDepth(51);
    this.hud = {
      coins: label(this, 64, 41, '60', 24, C.ink, { fontStyle: 'bold' }).setOrigin(0, 0.5).setDepth(51),
      seeds: label(this, 156, 41, '3', 24, C.ink, { fontStyle: 'bold' }).setOrigin(0, 0.5).setDepth(51),
      day: label(this, 268, 41, '第 1 天', 22, C.inkSoft).setOrigin(0, 0.5).setDepth(51),
      todo: label(this, 24, 82, '', 16, C.inkSoft).setOrigin(0, 0.5).setDepth(51),
      total: label(this, 24, 101, '', 14, C.inkSoft).setOrigin(0, 0.5).setDepth(51),
      level: label(this, BADGE_CENTER, 41, 'Lv.1', 22, C.ink, { fontStyle: 'bold' }).setOrigin(0.5).setDepth(51),
    };
    this.add.image(142, 41, 'seedbag').setDepth(51);

    // Which farm is this, and how far along is it (design doc §4): a badge that is also the
    // way into the subject picker, so a second farm is always one click away.
    this.badgeGfx = this.add.graphics().setDepth(51);
    this.drawBadge();
    this.add
      .text(BADGE_CENTER, 58, '', { fontSize: '11px', color: '#8a7c6a' })
      .setOrigin(0.5, 0)
      .setDepth(51)
      .setName('subjectHint');
    makeButton(this, 700, 41, 148, 40, '换科目 / 新农场', () => gameContext.openOverlay('subjects'), { fill: 0xfff8e9, fontSize: 15 }).container.setDepth(52);

    // Bottom bar buttons.
    makeButton(this, 92, 566, 148, 44, '种子袋', () => this.openSeedBag(), { fill: 0xfff8e9 }).container.setDepth(52);
    makeButton(this, 250, 566, 148, 44, '小商店', () => this.openShop(), { fill: 0xfff8e9 }).container.setDepth(52);
    makeButton(this, 408, 566, 148, 44, '作物图鉴', () => this.openAlbum(), { fill: 0xfff8e9 }).container.setDepth(52);
    makeButton(this, 566, 566, 130, 44, '睡觉 ▸ 明天', () => this.sleep(), { fill: 0xe9f4dc }).container.setDepth(52);
    makeButton(this, 716, 566, 128, 44, '说明 / 设置', () => this.openHelp(), { fill: 0xfff8e9 }).container.setDepth(52);
    this.greenhouseBtn = makeButton(this, 700, 90, 148, 40, '温室保鲜 +3 天', () => {
      const target = this.store.farm.plots.findIndex((p) => p && !p.hasBug && p.cropStage < RULES.stageRipe);
      if (target < 0) {
        this.toast('现在没有可以放进温室的作物。');
        return;
      }
      this.toast(this.store.preserve(target).message);
    }, { fill: 0xdff3e5, fontSize: 14 }).container.setDepth(52).setVisible(false);
  }

  private buildPlots(): void {
    for (let i = 0; i < RULES.plotCount; i++) {
      const col = i % COLUMNS;
      const row = Math.floor(i / COLUMNS);
      const x = GRID_LEFT + col * (PLOT_W + GAP_X) + PLOT_W / 2;
      const y = GRID_TOP + row * (PLOT_H + GAP_Y) + PLOT_H / 2;

      const soil = this.add.image(0, 0, `plot_${subjectInfo(this.store.subject).id}`);
      const crop = this.add.image(0, -22, 'crop_seed').setOrigin(0.5, 1).setVisible(false);
      const ring = this.add.graphics();
      const drop = this.add.image(0, -92, 'drop').setVisible(false);
      const ripe = this.add.image(0, -92, 'glow').setVisible(false).setTint(C.gold).setScale(0.7).setAlpha(0.85);
      const bug = this.add.image(24, -54, 'bug').setVisible(false);
      const name = label(this, 0, -PLOT_H / 2 + 8, '', 15, C.cream).setOrigin(0.5, 0);
      const due = label(this, 0, PLOT_H / 2 - 10, '', 14, 0xfff3d8).setOrigin(0.5, 1);

      // The droplet bobs so a due crop is visible at a glance.
      this.tweens.add({ targets: [drop, ripe], y: '-=6', duration: 900, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });

      const container = this.add.container(x, y, [soil, ring, crop, ripe, drop, bug, name, due]);
      container.setSize(PLOT_W, PLOT_H);
      container.setInteractive(new Phaser.Geom.Rectangle(-PLOT_W / 2, -PLOT_H / 2, PLOT_W, PLOT_H), Phaser.Geom.Rectangle.Contains);
      container.on('pointerdown', () => this.clickPlot(i));
      container.on('pointerover', () => this.hoverPlot(i, true));
      container.on('pointerout', () => this.hoverPlot(i, false));

      this.plots.push({ index: i, x, y, container, soil, crop, badge: container, drop, ripe, bug, name, due, ring });
    }
    this.refreshPlots();
  }

  private buildDecorations(): void {
    this.habitat = this.add.container(0, 0).setDepth(4);
    this.drawFarm();
  }

  /** Decorations sit around the grid: fences on the border, lamps at the entrance, etc. */
  private drawFarm(): void {
    this.habitat.removeAll(true);
    const g = this.add.graphics();
    const counts: Record<string, number> = {};
    for (const d of this.store.farm.decorations) counts[d] = (counts[d] ?? 0) + 1;

    const fenceN = counts['fence'] ?? 0;
    for (let i = 0; i < fenceN; i++) {
      // A ring of fence around the plot grid, growing outward with each purchase.
      const x = 46 + i * (PLOT_W + GAP_X + 12);
      for (let y = 158; y < 520; y += 40) {
        g.fillStyle(0xe4c79a, 1);
        g.fillRoundedRect(x, y, 9, 30, 3);
        g.fillStyle(0xc9a274, 1);
        g.fillRect(x + 2, y + 10, 5, 6);
      }
      g.fillStyle(0xe4c79a, 1);
      g.fillRect(x, 168, 9, 6);
    }

    const beds = counts['flowerbed'] ?? 0;
    for (let i = 0; i < beds; i++) {
      const x = 96 + i * 86;
      const y = 528;
      g.fillStyle(0xa2603c, 1);
      g.fillRoundedRect(x - 34, y - 12, 68, 26, 6);
      g.fillStyle(0xb8734a, 1);
      g.fillRoundedRect(x - 31, y - 10, 62, 12, 5);
      const petals = [C.petal, 0xf7c85c, 0xa88adf];
      for (let f = 0; f < 3; f++) {
        g.fillStyle(petals[(i + f) % 3], 1);
        g.fillCircle(x - 18 + f * 18, y - 14, 7);
        g.fillStyle(C.gold, 1);
        g.fillCircle(x - 18 + f * 18, y - 14, 3);
      }
    }

    const lamps = counts['lamp'] ?? 0;
    for (let i = 0; i < lamps; i++) {
      const x = 352 - i * 96;
      const y = 524;
      g.fillStyle(0x6f6656, 1);
      g.fillRect(x - 2, y - 54, 5, 54);
      g.fillStyle(0x4f493c, 1);
      g.fillRoundedRect(x - 12, y - 56, 24, 10, 4);
      g.fillStyle(0xffe6a1, 0.95);
      g.fillRoundedRect(x - 9, y - 74, 18, 20, 6);
      g.fillStyle(0xfff6d6, 1);
      g.fillCircle(x, y - 64, 5);
    }

    const nests = counts['nest'] ?? 0;
    for (let i = 0; i < nests; i++) {
      const x = 690;
      const y = 292 + i * 96;
      g.fillStyle(0xa9744a, 1);
      g.fillRoundedRect(x - 40, y - 34, 80, 40, 10);
      g.fillStyle(0xc78f5e, 1);
      g.fillRoundedRect(x - 34, y - 30, 68, 30, 8);
      g.fillStyle(0x8a5c38, 1);
      g.fillEllipse(x, y - 2, 40, 14);
      g.fillStyle(0xf3e6cf, 1);
      g.fillCircle(x - 12, y - 12, 6);
      g.fillStyle(0xffffff, 1);
      g.fillCircle(x + 10, y - 16, 4);
    }
    this.habitat.add(g);
  }

  private buildFarmer(): void {
    this.farmer = this.add.image(400, 500, 'farmer').setOrigin(0.5, 1).setDepth(30);
  }

  private buildToast(): void {
    const g = new Phaser.GameObjects.Graphics(this);
    g.fillStyle(C.ink, 0.9);
    g.fillRoundedRect(-230, -26, 460, 52, 14);
    this.toastText = label(this, 0, 0, '', 18, 0xfff8e9).setOrigin(0.5);
    this.toastBox = this.add.container(400, 116, [g, this.toastText]).setDepth(70).setAlpha(0);
  }

  // --- state → picture ----------------------------------------------------------

  private refreshPlots(): void {
    // Switching farms changes the field, the soil and the badge, not just the crops.
    if (this.store.subject !== this.paintedSubject) {
      this.paintedSubject = this.store.subject;
      this.drawGround();
      for (const v of this.plots) v.soil.setTexture(`plot_${this.paintedSubject}`);
      this.drawBadge();
    }
    for (const view of this.plots) {
      const unlocked = view.index < this.store.unlocks().plotCount;
      const plot = this.store.plotAt(view.index);
      view.ring.clear();
      view.container.setAlpha(unlocked ? 1 : 0.55);
      if (!plot) {
        view.crop.setVisible(false);
        view.drop.setVisible(false);
        view.ripe.setVisible(false);
        view.bug.setVisible(false);
        view.name.setText('');
        view.due.setText(unlocked ? '空地' : `Lv.2 解锁第 ${view.index + 1} 块`);
        view.due.setColor(unlocked ? '#f3e5cd' : '#6e6253');
        continue;
      }
      const card = CARD_BY_ID[plot.knowledgeId];
      view.name.setText(card?.topic ?? '作物');
      const stage = plot.cropStage >= 3 ? 'ripe' : plot.cropStage === 2 ? 'bud' : plot.cropStage === 1 ? 'sprout' : 'seed';
      const texture = `crop_${stage}_${this.store.subject}`;
      view.crop.setTexture(texture).setVisible(true);
      if (this.store.unlocks().alternateCrop) view.crop.setTint(subjectInfo(this.store.subject).petal);
      else view.crop.clearTint();
      const need = this.store.needAt(view.index);
      view.drop.setVisible(need === 'water');
      view.ripe.setVisible(need === 'harvest');
      view.bug.setVisible(plot.hasBug);
      view.due.setText(this.store.dueLabel(view.index));
      const dueColor = need === 'water' ? '#2f9ed0' : need === 'harvest' ? '#b8860b' : need === 'bug' ? '#8a5f22' : '#f3e5cd';
      view.due.setColor(dueColor);
      if (need === 'water' || need === 'harvest') {
        view.ring.lineStyle(3, need === 'harvest' ? C.gold : C.water, 1);
        view.ring.strokeRoundedRect(-PLOT_W / 2 + 3, -PLOT_H / 2 + 3, PLOT_W - 6, PLOT_H - 6, 14);
      }
    }
  }

  private refreshHud(): void {
    const d = this.store.data;
    const farm = this.store.farm;
    this.hud.coins.setText(String(farm.coins));
    this.hud.seeds.setText(String(farm.seeds));
    this.hud.day.setText(`第 ${this.store.dayNumber} 天`);
    const ready = this.store.readyCount;
    this.hud.todo.setText(ready > 0 ? `有 ${ready} 块地等你（水滴 / 收获）` : '地里都在长，按「睡觉」到明天');
    const lv = this.store.levelOf(farm);
    this.hud.level.setText(`Lv.${lv.level}`);
    this.greenhouseBtn?.setVisible(unlocksForLevel(lv.level).greenhouse);
    const hint = this.children.getByName('subjectHint') as Phaser.GameObjects.Text | null;
    hint?.setText(this.store.subjectName);
    hint?.setColor(HEX(subjectInfo(this.store.subject).accent));
    this.hud.total.setText(`收获 ${Object.values(farm.harvests).reduce((a, b) => a + b, 0)} 个作物 · 玩了 ${Math.round(d.totalPlayTime / 60)} 分钟`);
    this.nightLayer.setAlpha(this.store.data.dayOffset > 0 ? 0.12 : 0);
  }

  private hoverPlot(i: number, on: boolean): void {
    const view = this.plots[i];
    if (!view) return;
    this.tweens.add({ targets: view.container, scale: on ? 1.03 : 1, duration: 120 });
  }

  /** True while a quiz or a card is on top, so the farm stops taking keys and clicks. */
  covered(): boolean {
    const mgr = this.game.scene;
    return (['Review', 'Harvest', 'Overlay'] as const).some((k) => {
      const s = mgr.getScene(k) as Phaser.Scene | null;
      return !!s && s.scene.isActive();
    });
  }

  // --- input -------------------------------------------------------------------

  private bindInput(): void {
    const kb = this.input.keyboard!;
    this.keys = kb.addKeys('W,A,S,D,UP,DOWN,LEFT,RIGHT,SPACE,E') as Record<string, Phaser.Input.Keyboard.Key>;
    kb.on('keydown-E', () => this.interactNearest());
    kb.on('keydown-SPACE', () => this.interactNearest());
    kb.on('keydown-P', () => this.openSeedBag());
  }

  private clickPlot(i: number): void {
    if (this.covered()) return;
    if (i >= this.store.unlocks().plotCount) {
      this.toast('这块地要到 Lv.2 才解锁，先照顾好第一排。');
      return;
    }
    const view = this.plots[i];
    const plot = this.store.plotAt(i);
    const near = Phaser.Math.Distance.Between(this.farmer.x, this.farmer.y, view.x, view.y) <= RULES.reach;
    if (!near) {
      this.farmerTarget = { x: view.x, y: view.y + 34 };
      this.pendingPlot = i;
      this.toast('走过去看看…');
      return;
    }
    this.actOnPlot(i);
  }

  private pendingPlot: number | null = null;

  /** Space / E: act on the closest plot within reach. */
  private interactNearest(): void {
    if (this.covered()) return;
    let best: PlotView | null = null;
    let bestD = Number.POSITIVE_INFINITY;
    for (const view of this.plots) {
      const d = Phaser.Math.Distance.Between(this.farmer.x, this.farmer.y, view.x, view.y);
      if (d < bestD) {
        bestD = d;
        best = view;
      }
    }
    if (!best) return;
    if (bestD > RULES.reach) {
      this.toast('走近一点再按空格');
      return;
    }
    this.interactedThisFrame = true;
    this.actOnPlot(best.index);
  }

  /** What clicking a plot does, by what it needs. Public so --self-test can drive it exactly. */
  actOnPlot(i: number): boolean {
    if (i >= this.store.unlocks().plotCount) {
      this.toast('这块地要到 Lv.2 才解锁，先照顾好第一排。');
      return false;
    }
    const plot = this.store.plotAt(i);
    if (!plot) {
      this.openSeedBag();
      return true;
    }
    const need = this.store.needAt(i);
    if (need === 'water' || need === 'bug') {
      // A plot with a bug on it opens the same question in correction mode: retype it right.
      gameContext.openReview(i, need === 'bug' ? 'correction' : 'water');
      return true;
    }
    if (need === 'harvest') {
      gameContext.openHarvest(i);
      return true;
    }
    this.toast(this.store.dueLabel(i) === '' ? '让它再长一长。' : `${this.store.dueLabel(i)}，不用着急。`);
    return false;
  }

  private sleep(): void {
    const res = this.store.sleep();
    this.toast(res.message);
    // A quick fade sells the night, then the farm comes back lit.
    this.nightLayer.setAlpha(0.55);
    this.tweens.add({ targets: this.nightLayer, alpha: 0.12, duration: 700, ease: 'Sine.easeOut' });
    gameContext.record('sleep', res.message);
  }

  private openSeedBag(): void {
    gameContext.openOverlay('seedbag');
  }
  private openShop(): void {
    gameContext.openOverlay('shop');
  }
  private openAlbum(): void {
    gameContext.openOverlay('album');
  }
  private openHelp(): void {
    gameContext.openOverlay('help');
  }

  toast(message: string): void {
    this.toastText.setText(message);
    this.toastBox.setAlpha(1);
    this.toastBox.setY(140);
    this.tweens.add({ targets: this.toastBox, y: 116, duration: 220, ease: 'Back.easeOut' });
    this.toastTimer?.remove();
    this.toastTimer = this.time.delayedCall(2600, () => {
      this.tweens.add({ targets: this.toastBox, alpha: 0, duration: 350 });
    });
    gameContext.record('toast', message);
  }

  private showIntroIfNeeded(): void {
    if (!this.store.data.seenIntro) {
      gameContext.openOverlay('intro');
    }
  }

  // --- frame -------------------------------------------------------------------

  update(_time: number, delta: number): void {
    this.interactedThisFrame = false;
    const speed = RULES.walkSpeed * Math.min(delta, 50) / 1000;
    let dx = 0;
    let dy = 0;
    if (this.keys.A?.isDown || this.keys.LEFT?.isDown) dx -= 1;
    if (this.keys.D?.isDown || this.keys.RIGHT?.isDown) dx += 1;
    if (this.keys.W?.isDown || this.keys.UP?.isDown) dy -= 1;
    if (this.keys.S?.isDown || this.keys.DOWN?.isDown) dy += 1;

    if (dx || dy) {
      this.farmerTarget = null;
      this.pendingPlot = null;
      const len = Math.hypot(dx, dy) || 1;
      this.farmer.x = Phaser.Math.Clamp(this.farmer.x + (dx / len) * speed, RULES.minX, RULES.maxX);
      this.farmer.y = Phaser.Math.Clamp(this.farmer.y + (dy / len) * speed, RULES.minY, RULES.maxY);
      this.farmer.setFlipX(dx < 0);
      this.farmer.y += Math.sin(this.time.now / 90) * 0.6;
    } else if (this.farmerTarget) {
      const d = Phaser.Math.Distance.Between(this.farmer.x, this.farmer.y, this.farmerTarget.x, this.farmerTarget.y);
      if (d < 6) {
        this.farmerTarget = null;
        if (this.pendingPlot !== null) {
          const i = this.pendingPlot;
          this.pendingPlot = null;
          this.actOnPlot(i);
        }
      } else {
        const step = Math.min(speed, d);
        this.farmer.x += ((this.farmerTarget.x - this.farmer.x) / d) * step;
        this.farmer.y += ((this.farmerTarget.y - this.farmer.y) / d) * step;
        this.farmer.setFlipX(this.farmerTarget.x < this.farmer.x);
      }
    }
    this.farmer.setDepth(30 + this.farmer.y / 1000);
    gameContext.tickPlayTime(delta);
  }

  /** For --self-test: where the farmer stands. */
  farmerPosition(): { x: number; y: number } {
    return { x: this.farmer.x, y: this.farmer.y };
  }

  get hudText(): { coins: string; seeds: string; day: string; todo: string; total: string } {
    return {
      coins: this.hud.coins.text,
      seeds: this.hud.seeds.text,
      day: this.hud.day.text,
      todo: this.hud.todo.text,
      total: this.hud.total.text,
    };
  }
}
