/**
 * FarmStore — all of the game's rules as plain data, no Phaser (request §四.1: the systems
 * only compute, the scenes only draw and take input).
 *
 * Every action writes the save immediately (request §四.2: automatic save after plant,
 * review, correction, harvest and purchase).
 */
import { KNOWLEDGE_CARDS, CARD_BY_ID } from '../data/knowledgeCards';
import { SHOP_BY_ID } from '../data/shop';
import { RULES } from './rules';
import { saveSystem } from './SaveSystem';
import { addDays, daysUntilDue, isDue, newCard, stageForReps, todayString, updateCard } from './SpacedRepetitionSystem';
import type { CardState, KnowledgeCard, PlotState, Quality, SaveData } from './types';

export interface ActionResult {
  ok: boolean;
  message: string;
}

/** What a plot currently needs from the student (drives the droplet/ripe icon). */
export type PlotNeed = 'empty' | 'waiting' | 'water' | 'bug' | 'harvest';

export class FarmStore {
  data: SaveData;
  /** Variant index last used per knowledge card, so the next question differs. */
  private lastVariant: Record<string, number> = {};
  private listeners: (() => void)[] = [];

  constructor(data: SaveData) {
    this.data = data;
  }

  // --- clock -------------------------------------------------------------------

  /** The farm's calendar date: the real date plus every night the student slept through. */
  get today(): string {
    return addDays(todayString(), this.data.dayOffset);
  }

  /** Day number since the first opening, 1-based. */
  get dayNumber(): number {
    return this.data.dayOffset + 1;
  }

  sleep(): ActionResult {
    this.data.dayOffset += RULES.daysPerSleep;
    const coinSeed = this.topUpSeedsIfStuck();
    this.persist();
    return { ok: true, message: coinSeed ? `睡了一觉，第 ${this.dayNumber} 天。给你留了 1 颗种子。` : `睡了一觉，第 ${this.dayNumber} 天。` };
  }

  // --- planting ----------------------------------------------------------------

  plant(plotIndex: number, knowledgeId: string): ActionResult {
    const plot = this.data.farm.plots[plotIndex];
    if (plot) return { ok: false, message: '这块地已经有作物了。' };
    if (!CARD_BY_ID[knowledgeId]) return { ok: false, message: '没有这个知识点。' };
    if (this.data.farm.seeds <= 0) return { ok: false, message: '种子用完了：收获一个作物能再得到 1 颗种子。' };
    if (this.data.farm.plots.some((p) => p?.knowledgeId === knowledgeId)) {
      return { ok: false, message: '这个知识点已经种在地里了。' };
    }
    const card = this.data.cards[knowledgeId] ?? newCard(this.today);
    this.data.cards[knowledgeId] = card;
    this.data.farm.plots[plotIndex] = {
      knowledgeId,
      cropStage: 0,
      hasBug: false,
      plantedDay: this.dayNumber,
    };
    this.data.farm.seeds -= 1;
    this.persist();
    return { ok: true, message: '种下啦！明天记得来浇水哦。' };
  }

  // --- what a plot needs -------------------------------------------------------

  needAt(plotIndex: number): PlotNeed {
    const plot = this.data.farm.plots[plotIndex];
    if (!plot) return 'empty';
    if (plot.hasBug) return 'bug';
    if (plot.cropStage >= RULES.stageRipe) return 'harvest';
    const card = this.data.cards[plot.knowledgeId];
    return card && isDue(card, this.today) ? 'water' : 'waiting';
  }

  plotAt(i: number): PlotState | null {
    return this.data.farm.plots[i] ?? null;
  }

  cardOf(plot: PlotState): CardState | undefined {
    return this.data.cards[plot.knowledgeId];
  }

  cardFor(knowledgeId: string): KnowledgeCard | undefined {
    return CARD_BY_ID[knowledgeId];
  }

  /** "明天到期" / "今天到期" / "晚 2 天" — what the plot's little label says. */
  dueLabel(plotIndex: number): string {
    const plot = this.data.farm.plots[plotIndex];
    if (!plot) return '';
    if (plot.hasBug) return '有虫子';
    if (plot.cropStage >= RULES.stageRipe) return '可以收获';
    const card = this.data.cards[plot.knowledgeId];
    if (!card) return '';
    const d = daysUntilDue(card, this.today);
    if (d <= 0) return '今天浇水';
    if (d === 1) return '明天浇水';
    return `${d} 天后浇水`;
  }

  /** How many plots are ready to be watered or harvested (the HUD's "待办"). */
  get readyCount(): number {
    return this.data.farm.plots.reduce((n, _p, i) => (['water', 'harvest', 'bug'].includes(this.needAt(i)) ? n + 1 : n), 0);
  }

  // --- reviewing ---------------------------------------------------------------

  /**
   * One review. `quality` comes from the quiz: forgot when wrong, hard when a hint was
   * used or the answer was slow, good otherwise. A forgotten review only stops the crop:
   * its stage is kept (crops never die), and a bug appears until the student corrects it.
   */
  review(plotIndex: number, quality: Quality): ActionResult {
    const plot = this.data.farm.plots[plotIndex];
    if (!plot) return { ok: false, message: '这块地是空的。' };
    if (plot.hasBug) return { ok: false, message: '先把叶子上的小虫订正掉。' };
    if (this.needAt(plotIndex) !== 'water') return { ok: false, message: '还没到期，先让它长一长。' };
    const card = this.data.cards[plot.knowledgeId] ?? newCard(this.today);
    const next = updateCard(card, quality, this.today);

    if (quality === 'forgot') {
      // Scheduling resets to tomorrow, but the visual stage stays where it was.
      this.data.cards[plot.knowledgeId] = next;
      plot.hasBug = true;
      this.persist();
      return { ok: true, message: '叶子上的小虫要订正一下才能飞走。' };
    }

    plot.cropStage = Math.min(RULES.stageRipe, (plot.cropStage + 1)) as 0 | 1 | 2 | 3;
    // Keep the stored stage in step with the card's own mapping for a first planting.
    if (plot.cropStage < stageForReps(next.reps)) plot.cropStage = stageForReps(next.reps);
    this.data.cards[plot.knowledgeId] = next;
    this.persist();
    const grew = plot.cropStage === RULES.stageRipe ? '成熟了，点它可以收获！' : '又长高了一截，' + this.dueLabel(plotIndex) + '。';
    return { ok: true, message: `浇水成功，${grew}` };
  }

  /** The student retyped the missed question correctly: the bug flies away. */
  correctBug(plotIndex: number): ActionResult {
    const plot = this.data.farm.plots[plotIndex];
    if (!plot) return { ok: false, message: '这块地是空的。' };
    plot.hasBug = false;
    this.persist();
    return { ok: true, message: '小虫飞走了，作物还是好好长着。' };
  }

  /** The 3-question harvest quiz passed. */
  harvest(plotIndex: number): ActionResult {
    const plot = this.data.farm.plots[plotIndex];
    if (!plot) return { ok: false, message: '这块地是空的。' };
    if (plot.cropStage < RULES.stageRipe) return { ok: false, message: '还没成熟，先浇水复习。' };
    if (plot.hasBug) return { ok: false, message: '先把小虫订正掉。' };
    const name = CARD_BY_ID[plot.knowledgeId]?.topic ?? '作物';
    this.data.farm.coins += RULES.harvestCoins;
    this.data.farm.seeds += RULES.harvestSeeds;
    this.data.farm.harvests[plot.knowledgeId] = (this.data.farm.harvests[plot.knowledgeId] ?? 0) + 1;
    this.data.farm.plots[plotIndex] = null;
    this.persist();
    return { ok: true, message: `收获了「${name}」× 1，得到 ${RULES.harvestCoins} 积分和 1 颗种子！` };
  }

  // --- shop --------------------------------------------------------------------

  decorationCount(itemId: string): number {
    return this.data.farm.decorations.filter((d) => d === itemId).length;
  }

  buy(itemId: string): ActionResult {
    const item = SHOP_BY_ID[itemId];
    if (!item) return { ok: false, message: '商店里没有这个。' };
    const isSeed = item.kind === 'seed';
    const owned = isSeed ? this.data.farm.seeds : this.decorationCount(itemId);
    if (!isSeed && owned >= item.limit) return { ok: false, message: `${item.name}已经摆满了。` };
    if (this.data.farm.coins < item.price) return { ok: false, message: `还差 ${item.price - this.data.farm.coins} 积分。` };
    this.data.farm.coins -= item.price;
    if (isSeed) {
      this.data.farm.seeds += 1;
    } else {
      this.data.farm.decorations.push(itemId);
    }
    this.persist();
    return {
      ok: true,
      message: isSeed ? `买到了${item.name}，种子袋里现在有 ${this.data.farm.seeds} 颗。` : `买到了${item.name}，已经摆进农场。`,
    };
  }

  // --- quiz material -----------------------------------------------------------

  /** A question for this knowledge point, a different variant each time where possible. */
  pickVariant(knowledgeId: string): { index: number; question: string; answer: string; accepts: string[]; tip?: string } | null {
    const card = CARD_BY_ID[knowledgeId];
    if (!card || card.variants.length === 0) return null;
    const last = this.lastVariant[knowledgeId] ?? -1;
    let index = Math.floor(Math.random() * card.variants.length);
    if (card.variants.length > 1 && index === last) index = (index + 1) % card.variants.length;
    this.lastVariant[knowledgeId] = index;
    const v = card.variants[index];
    return { index, question: v.question, answer: v.answer, accepts: v.accepts ?? [], tip: v.tip };
  }

  pickVariantAt(knowledgeId: string, index: number) {
    const card = CARD_BY_ID[knowledgeId];
    const v = card?.variants[index % (card?.variants.length || 1)];
    return v ? { index, question: v.question, answer: v.answer, accepts: v.accepts ?? [], tip: v.tip } : null;
  }

  variantCount(knowledgeId: string): number {
    return CARD_BY_ID[knowledgeId]?.variants.length ?? 0;
  }

  // --- housekeeping ------------------------------------------------------------

  private topUpSeedsIfStuck(): boolean {
    const empty = this.data.farm.plots.every((p) => p === null);
    if (empty && this.data.farm.seeds <= 0) {
      this.data.farm.seeds += RULES.pitySeeds;
      return true;
    }
    return false;
  }

  addPlayTime(seconds: number): void {
    this.data.totalPlayTime += Math.max(0, seconds);
  }

  persist(): void {
    this.data = saveSystem.save(this.data);
    this.listeners.forEach((fn) => fn());
  }

  onChange(fn: () => void): () => void {
    this.listeners.push(fn);
    return () => {
      this.listeners = this.listeners.filter((f) => f !== fn);
    };
  }

  cards(): KnowledgeCard[] {
    return KNOWLEDGE_CARDS;
  }
}
