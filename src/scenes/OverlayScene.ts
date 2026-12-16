import Phaser from 'phaser';
import { gameContext, type OverlayId } from '../game/context';
import { SHOP_ITEMS } from '../data/shop';
import { KNOWLEDGE_CARDS, CARD_BY_ID } from '../data/knowledgeCards';
import { RULES } from '../systems/rules';
import { saveSystem } from '../systems/SaveSystem';
import type { FarmStore } from '../systems/FarmStore';
import { C, HEX, label, makeButton, panel } from '../ui/theme';

interface OverlayData {
  id: OverlayId;
}

/**
 * OverlayScene: the seed bag, the shop, the harvest album, the first-run intro and help.
 *
 * Everything a card creates is kept in `body` and destroyed on re-render. Objects stay at the
 * top level of the scene — they are NOT reparented into one container — because Phaser ranks
 * pointer hits by the camera's render list, and a Container puts only itself in that list,
 * never its children. A button nested in a container would therefore rank below the
 * full-screen click-catcher and never receive a real click.
 */
export class OverlayScene extends Phaser.Scene {
  private store!: FarmStore;
  private id: OverlayId = 'seedbag';

  /** Which card is showing (the driver reads it to prove a button really opened it). */
  get overlayId(): OverlayId {
    return this.id;
  }

  /** True while a knowledge card is on top of the seed bag (the driver clicks through it). */
  get cardVisible(): boolean {
    return this.knowledgeOpen;
  }

  private body: Phaser.GameObjects.GameObject[] = [];
  private coinText?: Phaser.GameObjects.Text;
  private chosenKnowledge: string | null = null;
  private knowledgeOpen = false;

  constructor() {
    super('Overlay');
  }

  init(data: OverlayData): void {
    this.id = data?.id ?? 'seedbag';
  }

  create(): void {
    this.store = gameContext.store;
    this.body = [];
    this.chosenKnowledge = null;

    // Backdrop and the click-catcher sit at negative depth, so every card object is drawn —
    // and therefore hit-tested — above them.
    this.add.rectangle(400, 300, 800, 600, 0x2a2118, 0.45).setDepth(-2);
    const catcher = this.add.rectangle(400, 300, 800, 600, 0x000000, 0.001).setDepth(-1).setInteractive();
    catcher.on('pointerdown', () => {
      // Tapping the dimmed farm behind the card closes it — except on the intro, which the
      // player leaves with its own button so the rules are read first.
      if (this.id === 'intro') return;
      gameContext.store.data.seenIntro = true;
      gameContext.store.persist();
      gameContext.backToFarm();
    });
    this.render();
  }

  /** Keep a game object so the next render can clear it. */
  private keep<T extends Phaser.GameObjects.GameObject>(obj: T): T {
    this.body.push(obj);
    return obj;
  }

  private clearBody(): void {
    for (const o of this.body) o.destroy();
    this.body = [];
    this.knowledgeOpen = false;
  }

  private render(): void {
    this.clearBody();
    this.coinText = undefined;
    this.knowledgeOpen = false;
    if (this.id === 'seedbag') this.renderSeedBag();
    else if (this.id === 'shop') this.renderShop();
    else if (this.id === 'album') this.renderAlbum();
    else if (this.id === 'intro') this.renderIntro();
    else this.renderHelp();
  }

  private closeButton(x = 400, y = 520, text = '关闭'): void {
    const b = makeButton(this, x, y, 150, 44, text, () => {
      gameContext.store.data.seenIntro = true;
      gameContext.store.persist();
      gameContext.backToFarm();
    }, { fill: 0xfff8e9 });
    this.keep(b.container);
  }

  private header(title: string, sub: string): void {
    this.keep(panel(this, 80, 44, 640, 470));
    const t = label(this, 400, 76, title, 26, C.ink, { fontStyle: 'bold' }).setOrigin(0.5);
    const s = label(this, 400, 110, sub, 16, C.inkSoft, { align: 'center', wordWrap: { width: 580 } }).setOrigin(0.5);
    this.keep(t);
    this.keep(s);
  }

  // --- seed bag ----------------------------------------------------------------

  private renderSeedBag(): void {
    const d = this.store.data;
    this.header('种子袋', `你有 ${d.farm.seeds} 颗种子。选一个知识点，看一张知识卡片，然后把它种到空地里。`);
    this.coinText = this.keep(label(this, 690, 76, `积分 ${d.farm.coins}`, 18, C.goldDark, { fontStyle: 'bold' }).setOrigin(1, 0.5));

    if (d.farm.seeds <= 0) {
      this.keep(label(this, 400, 150, '种子用完了：收获一个作物能再得到 1 颗，或者到小商店买一颗。', 18, C.petalDark, { align: 'center' }).setOrigin(0.5));
      this.closeButton();
      return;
    }

    const planted = new Set(d.farm.plots.filter((p) => p).map((p) => p!.knowledgeId));
    const list = KNOWLEDGE_CARDS.map((c, i) => ({ c, i })).filter(({ c }) => !planted.has(c.id));
    if (list.length === 0) {
      this.keep(label(this, 400, 300, '所有知识点都种在地里了，等它们长吧。', 20, C.inkSoft).setOrigin(0.5));
      this.closeButton();
      return;
    }

    const cols = 2;
    const rowsVisible = 6;
    list.slice(0, rowsVisible * cols).forEach(({ c }, i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const x = 140 + col * 300;
      const y = 160 + row * 52;
      const b = makeButton(this, x + 130, y, 280, 44, `${c.topic}  ·  ${'★'.repeat(c.difficulty)}`, () => this.showKnowledgeCard(c.id), {
        fill: this.chosenKnowledge === c.id ? 0xd8f0d4 : 0xfffdf5,
        fontSize: 17,
      });
      this.keep(b.container);
    });

    this.keep(label(this, 400, 486, '知识点种下后要「明天」复习一次才会发芽。', 15, C.inkSoft).setOrigin(0.5));
    this.closeButton(400, 548);
  }

  /** The knowledge card: one short idea and a worked example before the seed goes in. */
  private showKnowledgeCard(knowledgeId: string): void {
    const card = CARD_BY_ID[knowledgeId];
    const plots = this.store.data.farm.plots;
    const empty = plots.findIndex((p) => p === null);
    this.clearBody();
    this.knowledgeOpen = true;

    this.keep(panel(this, 110, 44, 580, 470));
    this.keep(label(this, 400, 80, card.topic, 26, C.ink, { fontStyle: 'bold' }).setOrigin(0.5));
    this.keep(label(this, 400, 112, `难度 ${'★'.repeat(card.difficulty)}`, 16, C.goldDark).setOrigin(0.5));
    this.keep(panel(this, 140, 140, 520, 100));
    this.keep(label(this, 400, 190, card.idea, 20, C.ink, { align: 'center', wordWrap: { width: 470 } }).setOrigin(0.5));
    this.keep(panel(this, 140, 254, 520, 96));
    this.keep(label(this, 400, 302, card.example, 18, C.inkSoft, { align: 'center', wordWrap: { width: 470 } }).setOrigin(0.5));

    const where = empty >= 0 ? `种到第 ${empty + 1} 块地` : '地里满了';
    const plant = makeButton(this, 400, 400, 260, 52, where, () => {
      if (empty < 0) {
        gameContext.backToFarm();
        gameContext.scene<Phaser.Scene>('Farm')?.scene.restart();
        return;
      }
      const res = this.store.plant(empty, knowledgeId);
      gameContext.record('plant', res.message);
      gameContext.scene<{ toast(m: string): void }>('Farm')?.toast(res.message);
      gameContext.backToFarm();
    }, { fill: 0xd8f0d4, fontSize: 20 });
    const back = makeButton(this, 400, 470, 180, 44, '换一个知识点', () => this.render(), { fill: 0xfff8e9 });
    this.keep(plant.container);
    this.keep(back.container);
  }

  // --- shop --------------------------------------------------------------------

  private renderShop(): void {
    const d = this.store.data;
    this.header('小商店', `收获作物得到积分，积分可以买种子，也可以装扮农场。你现在有 ${d.farm.coins} 积分。`);
    SHOP_ITEMS.forEach((item, i) => {
      const y = 162 + i * 68;
      const isSeed = item.kind === 'seed';
      const owned = isSeed ? d.farm.seeds : this.store.decorationCount(item.id);
      const full = !isSeed && owned >= item.limit;
      const affordable = d.farm.coins >= item.price;
      this.keep(panel(this, 120, y - 26, 560, 60));
      this.keep(label(this, 144, y - 12, item.name, 19, C.ink, { fontStyle: 'bold' }));
      this.keep(label(this, 144, y + 10, item.blurb, 14, C.inkSoft));
      this.keep(label(this, 500, y - 8, `${item.price} 积分`, 18, C.goldDark, { fontStyle: 'bold' }).setOrigin(1, 0.5));
      this.keep(label(this, 500, y + 12, isSeed ? `种子袋 ${owned} 颗` : `已有 ${owned} / ${item.limit}`, 13, C.inkSoft).setOrigin(1, 0.5));
      const buy = makeButton(this, 610, y, 96, 42, full ? '摆满了' : '购买', () => {
        const res = this.store.buy(item.id);
        gameContext.record('buy', res.message);
        gameContext.scene<{ toast(m: string): void }>('Farm')?.toast(res.message);
        this.render();
      }, { fill: affordable && !full ? 0xfff1c9 : 0xf0e8da, fontSize: 17 });
      buy.setEnabled(affordable && !full);
      this.keep(buy.container);
    });
    this.closeButton(400, 548);
  }

  // --- album -------------------------------------------------------------------

  private renderAlbum(): void {
    const d = this.store.data;
    const total = Object.values(d.farm.harvests).reduce((a, b) => a + b, 0);
    this.header('作物图鉴', `已经收获 ${total} 个作物。每个知识点收获过就会记在这里。`);
    KNOWLEDGE_CARDS.slice(0, 12).forEach((c, i) => {
      const col = i % 3;
      const row = Math.floor(i / 3);
      const x = 150 + col * 190;
      const y = 160 + row * 96;
      const got = d.farm.harvests[c.id] ?? 0;
      this.keep(panel(this, x - 82, y - 34, 164, 76));
      this.keep(label(this, x, y - 16, c.topic, 15, got > 0 ? C.ink : 0xb0a291, { align: 'center', wordWrap: { width: 150 } }).setOrigin(0.5));
      this.keep(label(this, x, y + 14, got > 0 ? `收获 × ${got}` : '还没收获', 14, got > 0 ? C.greenDark : 0xb0a291).setOrigin(0.5));
    });
    this.closeButton(400, 548);
  }

  // --- intro -------------------------------------------------------------------

  private renderIntro(): void {
    this.keep(panel(this, 90, 60, 620, 440));
    this.keep(label(this, 400, 100, '欢迎来到你的小农场', 28, C.ink, { fontStyle: 'bold' }).setOrigin(0.5));
    const lines = [
      '1. 点「种子袋」，选一个知识点，看完知识卡片就种下去。',
      '2. 种下的第二天，作物头上会有水滴：点它答一道题，答对就长高。',
      '   （真实的日子里，第二天打开就会有水滴。）',
      '3. 长了三次、成熟以后，点头上的金色光环，做 3 道小测就能收获。',
      '4. 收获得到 50 积分，用积分在「小商店」买栅栏、花坛、路灯和动物窝。',
      '',
      '答错也不要紧：作物永远不会死，只会停一下，订正后小虫就飞走了。',
      '想快点看到后面几天，就按「睡觉 ▸ 明天」。',
    ];
    lines.forEach((line, i) => {
      this.keep(label(this, 130, 150 + i * 30, line, i === 0 ? 18 : 17, i === lines.length - 1 || i === lines.length - 2 ? C.greenDark : C.ink, {
        wordWrap: { width: 540 },
      }));
    });
    const start = makeButton(this, 400, 460, 220, 50, '开始种地 ▸', () => {
      this.store.data.seenIntro = true;
      this.store.persist();
      gameContext.backToFarm();
      gameContext.openOverlay('seedbag');
    }, { fill: 0xd8f0d4, fontSize: 20 });
    this.keep(start.container);
  }

  // --- help --------------------------------------------------------------------

  private renderHelp(): void {
    this.keep(panel(this, 80, 44, 640, 470));
    this.keep(label(this, 400, 78, '怎么玩 · 设置', 26, C.ink, { fontStyle: 'bold' }).setOrigin(0.5));
    const rows = [
      '走路：方向键 / W A S D，或点地块让小人自己走过去',
      '互动：空格 或 E（浇水、订正、收获）',
      '答题：屏幕上的数字键，或直接用键盘打；回车提交',
      `种子：种一次用 1 颗，收获再得 1 颗（现在 ${this.store.data.farm.seeds} 颗）`,
      `间隔复习：答对 1 天 → 3 天 → 间隔 × ease；模糊 ×1.3；忘记回到 1 天`,
      `ease 从 ${RULES.easeStart} 起，最低 ${RULES.easeMin}，最高 ${RULES.easeMax}`,
      saveSystem.persistent ? '存档：存在这台设备的浏览器里，关掉再打开还在。' : '存档：这个浏览器不让保存，本次进度不会保存。',
    ];
    rows.forEach((r, i) => {
      this.keep(label(this, 120, 126 + i * 34, r, 17, C.inkSoft, { wordWrap: { width: 560 } }));
    });

    const reset = makeButton(this, 260, 460, 200, 44, '重新开始（清空存档）', () => {
      saveSystem.clear();
      gameContext.bootFresh();
      gameContext.backToFarm();
      gameContext.scene<Phaser.Scene>('Farm')?.scene.restart();
    }, { fill: 0xfde8e4, fontSize: 15 });
    this.keep(reset.container);
    this.closeButton(520, 460);
    this.keep(label(this, 400, 508, 'a 阶段：无账号、无云端、无排行，所有数据只在这台设备上。', 14, 0xa89a86).setOrigin(0.5));
  }
}
