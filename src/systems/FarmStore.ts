/**
 * FarmStore — all of the game's rules as plain data, no Phaser (request §四.1: the systems
 * only compute, the scenes only draw and take input).
 *
 * Design doc §3 adds subjects: one farm per subject, ever (一人一科一农场), and a knowledge
 * point can only be planted once inside its own subject's farm. Both are enforced here, in
 * `cultivate()` and `plant()`, not in the UI.
 *
 * Every action writes the save immediately (request §四.2: automatic save after plant,
 * review, correction, harvest and purchase).
 */
import { KNOWLEDGE_CARDS, CARD_BY_ID } from '../data/knowledgeCards';
import { SHOP_BY_ID } from '../data/shop';
import { SUBJECTS, SUBJECT_BY_ID } from '../data/subjects';
import { RULES } from './rules';
import { harvestedCount, levelOf, readiness, unlocksForLevel, type LevelInfo, type Readiness } from './Progression';
import { saveSystem, trimReviewLog } from './SaveSystem';
import { addDays, daysUntilDue, isDue, newCard, stageForReps, todayString, updateCard } from './SpacedRepetitionSystem';
import type { CardState, FarmSave, KnowledgeCard, PlotState, Quality, SaveData, Subject } from './types';
import { COMPREHENSIVE_PROJECTS, PROJECT_BY_ID } from '../../../shared/projects.ts';
import type { ProjectProgress, StudentAction, StudentActionType } from '../../../shared/contracts.ts';

export interface ActionResult {
  ok: boolean;
  message: string;
}

/** What a plot currently needs from the student (drives the droplet/ripe icon). */
export type PlotNeed = 'empty' | 'waiting' | 'water' | 'bug' | 'harvest';

export class FarmStore {
  data: SaveData;
  /** Set when a student signed in; mutations are then mirrored to the Worker. */
  actionSink: ((action: StudentAction) => void) | null = null;
  /** Offline mode is read-only: no local mutation is allowed. */
  readOnly = false;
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
    if (this.readOnly) return this.offlineError();
    this.data.dayOffset += RULES.daysPerSleep;
    const topped = this.topUpSeedsIfStuck();
    this.commit('sleep', {});
    return { ok: true, message: topped ? `睡了一觉，第 ${this.dayNumber} 天。给你留了 1 颗种子。` : `睡了一觉，第 ${this.dayNumber} 天。` };
  }

  unlocks(): ReturnType<typeof unlocksForLevel> {
    return unlocksForLevel(this.levelOf().level);
  }

  // --- subject farms (design doc §3) --------------------------------------------

  /** The farm the student is standing in. `currentSubject` always names an existing farm. */
  get farm(): FarmSave {
    return this.data.farms[this.data.currentSubject];
  }

  get subject(): Subject {
    return this.data.currentSubject;
  }

  /** The current subject's display name (数学农场 …), for the HUD. */
  get subjectName(): string {
    return SUBJECT_BY_ID[this.data.currentSubject]?.farmName ?? '农场';
  }

  /** Every farm the student has cultivated, in the subjects' own order. */
  get farms(): FarmSave[] {
    return SUBJECTS.map((s) => this.data.farms[s.id]).filter((f): f is FarmSave => !!f);
  }

  hasFarm(subject: Subject): boolean {
    return !!this.data.farms[subject];
  }

  /**
   * One farm per subject (§3.1 rule 2, §3.2 UNIQUE(user_id, subject)). A second attempt is
   * refused with the doc's own friendly wording rather than silently reusing the first.
   */
  cultivate(subject: Subject): ActionResult {
    if (this.readOnly) return this.offlineError();
    if (!SUBJECT_BY_ID[subject]) return { ok: false, message: '没有这个科目。' };
    if (this.data.farms[subject]) {
      this.data.currentSubject = subject;
      this.commit('cultivate', { subject });
      return { ok: true, message: `你已经开垦过${SUBJECT_BY_ID[subject].farmName}，直接进去就好。` };
    }
    this.data.farms[subject] = {
      subject,
      coins: RULES.startCoins,
      seeds: RULES.startSeeds,
      decorations: [],
      harvests: {},
      plots: Array.from({ length: RULES.plotCount }, () => null),
    };
    this.data.currentSubject = subject;
    this.commit('cultivate', { subject });
    return { ok: true, message: `开垦了${SUBJECT_BY_ID[subject].farmName}：${RULES.startCoins} 积分、${RULES.startSeeds} 颗种子。` };
  }

  /** Walk into a farm that already exists. */
  enter(subject: Subject): ActionResult {
    if (this.readOnly) return this.offlineError();
    const farm = this.data.farms[subject];
    if (!farm) return this.cultivate(subject);
    this.data.currentSubject = subject;
    this.commit('enter', { subject });
    return { ok: true, message: `来到${SUBJECT_BY_ID[subject]?.farmName ?? subject}。` };
  }

  // --- planting ----------------------------------------------------------------

  plant(plotIndex: number, knowledgeId: string): ActionResult {
    if (this.readOnly) return this.offlineError();
    const farm = this.farm;
    const unlocks = this.unlocks();
    if (plotIndex < 0 || plotIndex >= unlocks.plotCount) return { ok: false, message: '这块地还没有解锁，先把农场等级升到 Lv.2。' };
    const plot = farm.plots[plotIndex];
    if (plot) return { ok: false, message: '这块地已经有作物了。' };
    const card = CARD_BY_ID[knowledgeId];
    if (!card) return { ok: false, message: '没有这个知识点。' };
    // §3.1 rule 3: no knowledge point twice inside the same farm. The doc's own wording.
    if (farm.plots.some((p) => p?.knowledgeId === knowledgeId)) {
      return { ok: false, message: `这个知识点已经种在你的${SUBJECT_BY_ID[farm.subject]?.name ?? ''}农场里了。` };
    }
    // §3.1 rule 5: a knowledge id carries its subject as a prefix, so it can only be sown
    // in its own subject's farm — a maths card can't be planted in the English farm.
    if (card.subject !== farm.subject) {
      return { ok: false, message: `「${card.topic}」属于${SUBJECT_BY_ID[card.subject]?.name ?? card.subject}农场，不能种在这里。` };
    }
    if (farm.seeds <= 0) return { ok: false, message: '种子用完了：收获一个作物能再得到 1 颗种子，或者到小商店买一颗。' };
    const state = this.data.cards[knowledgeId] ?? newCard(this.today);
    this.data.cards[knowledgeId] = state;
    farm.plots[plotIndex] = {
      knowledgeId,
      cropStage: 0,
      hasBug: false,
      greenhouseUsed: false,
      plantedDay: this.dayNumber,
    };
    farm.seeds -= 1;
    this.commit('plant', { plotIndex, knowledgeId });
    return { ok: true, message: '种下啦！明天记得来浇水哦。' };
  }

  // --- what a plot needs -------------------------------------------------------

  needAt(plotIndex: number): PlotNeed {
    const plot = this.farm.plots[plotIndex];
    if (!plot) return 'empty';
    if (plot.hasBug) return 'bug';
    if (plot.cropStage >= RULES.stageRipe) return 'harvest';
    const card = this.data.cards[plot.knowledgeId];
    return card && isDue(card, this.today) ? 'water' : 'waiting';
  }

  plotAt(i: number): PlotState | null {
    return this.farm.plots[i] ?? null;
  }

  cardOf(plot: PlotState): CardState | undefined {
    return this.data.cards[plot.knowledgeId];
  }

  cardFor(knowledgeId: string): KnowledgeCard | undefined {
    return CARD_BY_ID[knowledgeId];
  }

  /** "明天到期" / "今天到期" / "晚 2 天" — what the plot's little label says. */
  dueLabel(plotIndex: number): string {
    const plot = this.farm.plots[plotIndex];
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
    return this.farm.plots.reduce((n, _p, i) => (['water', 'harvest', 'bug'].includes(this.needAt(i)) ? n + 1 : n), 0);
  }

  // --- reviewing ---------------------------------------------------------------

  /**
   * One review. `quality` comes from the quiz: forgot when wrong, hard when a hint was
   * used or the answer was slow, good otherwise. A forgotten review only stops the crop:
   * its stage is kept (crops never die), and a bug appears until the student corrects it.
   */
  review(plotIndex: number, quality: Quality): ActionResult {
    if (this.readOnly) return this.offlineError();
    const farm = this.farm;
    const plot = farm.plots[plotIndex];
    if (!plot) return { ok: false, message: '这块地是空的。' };
    if (plot.hasBug) return { ok: false, message: '先把叶子上的小虫订正掉。' };
    if (this.needAt(plotIndex) !== 'water') return { ok: false, message: '还没到期，先让它长一长。' };
    const card = this.data.cards[plot.knowledgeId] ?? newCard(this.today);
    const next = updateCard(card, quality, this.today);

    // The review log is what retention is measured from (design doc §5.3), so it records the
    // first answer on a due review whether it was right or not.
    this.logReview(plot.knowledgeId, quality !== 'forgot', quality);

    if (quality === 'forgot') {
      // Scheduling resets to tomorrow, but the visual stage stays where it was.
      this.data.cards[plot.knowledgeId] = next;
      plot.hasBug = true;
      this.rememberLevel();
      this.commit('review', { plotIndex, quality });
      return { ok: true, message: '叶子上的小虫要订正一下才能飞走。' };
    }

    plot.cropStage = Math.min(RULES.stageRipe, plot.cropStage + 1) as 0 | 1 | 2 | 3;
    // Keep the stored stage in step with the card's own mapping for a first planting.
    if (plot.cropStage < stageForReps(next.reps)) plot.cropStage = stageForReps(next.reps);
    this.data.cards[plot.knowledgeId] = next;
    this.rememberLevel();
    this.commit('review', { plotIndex, quality });
    const grew = plot.cropStage === RULES.stageRipe ? '成熟了，点它可以收获！' : '又长高了一截，' + this.dueLabel(plotIndex) + '。';
    return { ok: true, message: `浇水成功，${grew}` };
  }

  /** The student retyped the missed question correctly: the bug flies away. */
  correctBug(plotIndex: number): ActionResult {
    if (this.readOnly) return this.offlineError();
    const plot = this.farm.plots[plotIndex];
    if (!plot) return { ok: false, message: '这块地是空的。' };
    plot.hasBug = false;
    this.commit('correct', { plotIndex });
    return { ok: true, message: '小虫飞走了，作物还是好好长着。' };
  }

  /** The harvest quiz missed a question: put a bug on the plot without losing growth. */
  markBug(plotIndex: number): ActionResult {
    if (this.readOnly) return this.offlineError();
    const plot = this.farm.plots[plotIndex];
    if (!plot) return { ok: false, message: '这块地是空的。' };
    plot.hasBug = true;
    this.commit('mark-bug', { plotIndex });
    return { ok: true, message: '先订正这道题，再继续收获。' };
  }

  /** Lv.9 greenhouse: once per plant, delay the next due review by three days. */
  preserve(plotIndex: number): ActionResult {
    if (this.readOnly) return this.offlineError();
    if (!this.unlocks().greenhouse) return { ok: false, message: '温室要到 Lv.9 才开放。' };
    const plot = this.farm.plots[plotIndex];
    if (!plot) return { ok: false, message: '这块地是空的。' };
    if (plot.greenhouseUsed) return { ok: false, message: '这株作物已经用过一次温室保鲜了。' };
    const card = this.data.cards[plot.knowledgeId];
    if (!card) return { ok: false, message: '还没有复习记录。' };
    card.due = addDays(card.due, 3);
    plot.greenhouseUsed = true;
    this.commit('preserve', { plotIndex });
    return { ok: true, message: '温室保鲜成功：下次浇水延后 3 天。' };
  }

  /** The 3-question harvest quiz passed. */
  harvest(plotIndex: number): ActionResult {
    if (this.readOnly) return this.offlineError();
    const farm = this.farm;
    const plot = farm.plots[plotIndex];
    if (!plot) return { ok: false, message: '这块地是空的。' };
    if (plot.cropStage < RULES.stageRipe) return { ok: false, message: '还没成熟，先浇水复习。' };
    if (plot.hasBug) return { ok: false, message: '先把小虫订正掉。' };
    const name = CARD_BY_ID[plot.knowledgeId]?.topic ?? '作物';
    const before = levelOf(farm, this.data.cards).level;
    farm.coins += RULES.harvestCoins;
    farm.seeds += RULES.harvestSeeds;
    farm.harvests[plot.knowledgeId] = (farm.harvests[plot.knowledgeId] ?? 0) + 1;
    farm.plots[plotIndex] = null;
    this.rememberLevel();
    this.commit('harvest', { plotIndex });
    const after = levelOf(farm, this.data.cards);
    const levelled = after.level > before ? `农场升到 Lv.${after.level}！` : '';
    return { ok: true, message: `收获了「${name}」× 1，得到 ${RULES.harvestCoins} 积分和 1 颗种子！${levelled}` };
  }

  // --- levels and the comprehensive farm (design doc §4, §5) -------------------

  levelOf(farm = this.farm): LevelInfo {
    return levelOf(farm, this.data.cards);
  }

  harvestedOf(farm = this.farm): number {
    return harvestedCount(farm);
  }

  dueCountFor(farm: FarmSave): number {
    return farm.plots.reduce((n, plot) => {
      if (!plot || plot.hasBug || plot.cropStage >= RULES.stageRipe) return n;
      const card = this.data.cards[plot.knowledgeId];
      return card && isDue(card, this.today) ? n + 1 : n;
    }, 0);
  }

  get readiness(): Readiness {
    return readiness(this.data);
  }

  /**
   * §5.3 step 3: the mixed readiness check, `RULES.readinessQuestions` questions drawn from
   * the knowledge the student has actually harvested on the two qualifying subjects. The
   * questions come back in order so the driver can answer them without guessing.
   */
  readinessCheck(): { knowledgeId: string; subject: Subject; question: string; answer: string; accepts: string[] }[] {
    const gate = this.readiness;
    const subjects = gate.subjects.filter((s) => s.harvested > 0).map((s) => s.subject);
    const harvested = new Set<string>();
    for (const farm of this.farms) {
      for (const knowledgeId of Object.keys(farm.harvests)) {
        if ((farm.harvests[knowledgeId] ?? 0) > 0) harvested.add(knowledgeId);
      }
    }
    const usable = KNOWLEDGE_CARDS.filter(
      (c) => subjects.includes(c.subject) && c.variants.length > 0 && harvested.has(c.id),
    );
    const picked: typeof usable = [];
    for (let i = 0; i < RULES.readinessQuestions; i++) {
      // Round-robin across subjects first, so the 5 questions really are mixed (§5.3).
      const wantSubject = subjects.length ? subjects[i % subjects.length] : usable[i % usable.length].subject;
      const ofSubject = usable.filter((c) => c.subject === wantSubject);
      const source = ofSubject.length ? ofSubject : usable;
      const card = source[Math.floor(i * source.length / RULES.readinessQuestions) % source.length];
      if (!picked.includes(card)) picked.push(card);
    }
    while (picked.length < RULES.readinessQuestions) picked.push(usable[picked.length % usable.length]);
    return picked.slice(0, RULES.readinessQuestions).map((c, i) => {
      const v = c.variants[i % c.variants.length];
      return { knowledgeId: c.id, subject: c.subject, question: v.question, answer: v.answer, accepts: v.accepts ?? [] };
    });
  }

  /**
   * Record a check result. Passing needs `RULES.unlockCheckPass` of the questions right, and
   * the best score is kept so a later weaker attempt can't take the pass away.
   */
  submitReadinessCheck(right: number, total: number): { passed: boolean; message: string } {
    if (this.readOnly) return { passed: false, message: '当前离线，只能查看已经缓存的内容。' };
    const c = this.data.comprehensive;
    c.questions = total;
    if (right > c.bestScore) c.bestScore = right;
    const share = total > 0 ? right / total : 0;
    if (share >= RULES.unlockCheckPass) c.passed = true;
    this.commit('readiness-check', { right, total });
    return {
      passed: c.passed,
      message: c.passed
        ? `准备度检查 ${right}/${total}，通过了！`
        : `准备度检查 ${right}/${total}，还差一点：要答对 ${Math.ceil(RULES.unlockCheckPass * total)} 道。可以再来一次。`,
    };
  }

  /** The parent's confirmation (§5.3 step 4). Refused until the student is actually ready. */
  confirmAsParent(): ActionResult {
    if (this.readOnly) return this.offlineError();
    if (!this.readiness.ready) return { ok: false, message: '还没达到准备度，家长暂时不能开启综合农场。' };
    this.data.comprehensive.parentConfirmed = true;
    this.data.comprehensive.unlockedAt = Date.now();
    this.data.comprehensive.conditionSnapshot = {
      path: this.readiness.path,
      subjects: this.readiness.subjects,
      checkScore: this.readiness.checkScore,
    };
    this.persist();
    return { ok: true, message: '家长已确认，综合农场开启了！' };
  }

  // --- shop --------------------------------------------------------------------

  decorationCount(itemId: string): number {
    return this.farm.decorations.filter((d) => d === itemId).length;
  }

  buy(itemId: string): ActionResult {
    if (this.readOnly) return this.offlineError();
    const farm = this.farm;
    const item = SHOP_BY_ID[itemId];
    if (!item) return { ok: false, message: '商店里没有这个。' };
    if (item.unlockLevel && this.levelOf().level < item.unlockLevel) {
      return { ok: false, message: `${item.name}要到 Lv.${item.unlockLevel} 才开放。` };
    }
    const isSeed = item.kind === 'seed';
    const owned = isSeed ? farm.seeds : this.decorationCount(itemId);
    if (!isSeed && owned >= item.limit) return { ok: false, message: `${item.name}已经摆满了。` };
    if (farm.coins < item.price) return { ok: false, message: `还差 ${item.price - farm.coins} 积分。` };
    farm.coins -= item.price;
    if (isSeed) {
      farm.seeds += 1;
    } else {
      farm.decorations.push(itemId);
    }
    this.commit('buy', { itemId });
    return {
      ok: true,
      message: isSeed ? `买到了${item.name}，种子袋里现在有 ${farm.seeds} 颗。` : `买到了${item.name}，已经摆进农场。`,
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

  private logReview(knowledgeId: string, right: boolean, quality: Quality): void {
    this.data.reviewLog.push({
      id: `review-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`,
      knowledgeId,
      day: this.dayNumber,
      right,
      quality,
    });
    this.data.reviewLog = trimReviewLog(this.data.reviewLog);
  }

  private rememberLevel(farm = this.farm): void {
    const current = levelOf(farm, this.data.cards).level;
    farm.highestLevel = Math.max(farm.highestLevel ?? 1, current);
  }

  private topUpSeedsIfStuck(): boolean {
    const empty = this.farm.plots.every((p) => p === null);
    if (empty && this.farm.seeds <= 0) {
      this.farm.seeds += RULES.pitySeeds;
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

  markIntro(): void {
    if (this.readOnly || this.data.seenIntro) return;
    this.data.seenIntro = true;
    this.commit('intro', {});
  }

  /** Replace optimistic local data with an authoritative Worker snapshot. */
  replaceFromRemote(data: SaveData): void {
    this.data = saveSystem.save(data);
    this.listeners.forEach((fn) => fn());
  }

  private commit(type: StudentActionType, payload: Record<string, unknown>): void {
    this.persist();
    if (this.readOnly || !this.actionSink) return;
    this.actionSink({
      id: typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `act-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
      type,
      payload,
    });
  }

  private offlineError(): ActionResult {
    return { ok: false, message: '当前离线，只能查看已经缓存的内容。联网后刷新即可继续。' };
  }

  onChange(fn: () => void): () => void {
    this.listeners.push(fn);
    return () => {
      this.listeners = this.listeners.filter((f) => f !== fn);
    };
  }

  /** The cards of the current subject's farm only. */
  cards(): KnowledgeCard[] {
    return KNOWLEDGE_CARDS.filter((c) => c.subject === this.subject);
  }

  projectList() {
    return COMPREHENSIVE_PROJECTS;
  }

  projectProgress(projectId: string): ProjectProgress {
    const fallback: ProjectProgress = { status: 'available', bestScore: 0, questions: 5, completedAt: null };
    return this.data.projectProgress?.[projectId] ?? fallback;
  }

  submitProject(projectId: string, right: number): { passed: boolean; message: string } {
    if (this.readOnly) return { passed: false, message: '当前离线，只能查看已经缓存的内容。' };
    const project = PROJECT_BY_ID[projectId];
    if (!project) return { passed: false, message: '没有这个项目。' };
    if (!this.readiness.unlocked) return { passed: false, message: '综合农场还没有开启。' };
    const progress = this.projectProgress(projectId);
    progress.bestScore = Math.max(progress.bestScore, right);
    if (right >= project.passCount && progress.status !== 'completed') {
      progress.status = 'completed';
      progress.completedAt = Date.now();
      this.data.comprehensive.points = (this.data.comprehensive.points ?? 0) + project.rewardPoints;
      this.data.comprehensive.decorations = [...new Set([...(this.data.comprehensive.decorations ?? []), project.decorId])];
      this.data.earnedBadges ??= [];
      this.data.earnedBadges = [...new Set([...this.data.earnedBadges, project.badgeId])];
    }
    this.data.projectProgress ??= {};
    this.data.projectProgress[projectId] = progress;
    this.commit('project', { projectId, right });
    return {
      passed: right >= project.passCount,
      message: right >= project.passCount
        ? `项目完成：${project.title}！获得 ${project.rewardPoints} 综合积分和「${project.badgeName}」。`
        : `${right}/${project.steps.length}，再答对 ${project.passCount - right} 题就能完成。`,
    };
  }
}
