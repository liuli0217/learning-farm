/**
 * Levels and the comprehensive-farm gate (design doc §4 and §5) — pure functions over plain
 * data, so the numbers can be checked without a browser.
 *
 * §4.1: farm_score = harvested × 1.0 + mastery × 2.0, and each plant contributes
 * min(reps, 5) × ease / 2.5, so steady long-term revision counts for more than one lucky day.
 * §5.3: the comprehensive farm opens on real readiness — two subjects at Lv.4 with enough
 * harvested knowledge, retention ≥ 60%, a 5-question mixed check at ≥ 80% and a parent's OK.
 */
import { RULES } from './rules';
import type { CardState, FarmSave, ReviewLogEntry, SaveData, Subject } from './types';

export interface LevelInfo {
  level: number;
  /** Score already earned. */
  score: number;
  /** Score needed for the next level (null at the top level). */
  next: number | null;
  /** 0..1 towards the next level, 1 at the top. */
  progress: number;
}

export interface LevelUnlocks {
  plotCount: number;
  flowerbed: boolean;
  alternateCrop: boolean;
  path: boolean;
  secondDecorSlot: boolean;
  greenhouse: boolean;
  harvestBadge: boolean;
}

/** Design doc §4.3. Features can be shown as locked, but never removed once earned. */
export function unlocksForLevel(level: number): LevelUnlocks {
  return {
    plotCount: level >= 2 ? 6 : 3,
    flowerbed: level >= 3,
    alternateCrop: level >= 5,
    path: level >= 7,
    secondDecorSlot: level >= 7,
    greenhouse: level >= 9,
    harvestBadge: level >= 12,
  };
}

/** One plant's mastery contribution (§4.1). */
export function plantMastery(card: CardState | undefined): number {
  if (!card) return 0;
  return (Math.min(card.reps, RULES.masteryRepCap) * card.ease) / RULES.masteryEaseDiv;
}

/** §4.1: harvested knowledge points plus twice the mastery of everything growing. */
export function farmScore(farm: FarmSave, cards: Record<string, CardState>): number {
  const harvested = Object.values(farm.harvests).reduce((a, b) => a + b, 0);
  const mastery = farm.plots.reduce((sum, p) => sum + (p ? plantMastery(cards[p.knowledgeId]) : 0), 0);
  return harvested * RULES.harvestWeight + mastery * RULES.masteryWeight;
}

/**
 * §4.1 with one correction: a harvest is knowledge that was *brought in*, not knowledge
 * currently held, so it counts towards a level but never towards mastery — hence the harvest
 * score may carry a farm, while "fruit you still have growing" is what mastery means.
 */
export function levelFor(score: number): LevelInfo {
  const t = RULES.levelThresholds;
  let level = 1;
  for (let i = 0; i < t.length; i++) if (score >= t[i]) level = i + 1;
  const next = level < t.length ? t[level] : null;
  const from = t[level - 1];
  const progress = next === null ? 1 : Math.max(0, Math.min(1, (score - from) / (next - from)));
  return { level, score, next, progress };
}

export function levelOf(farm: FarmSave, cards: Record<string, CardState>): LevelInfo {
  const current = levelFor(farmScore(farm, cards));
  const highest = Math.max(1, farm.highestLevel ?? 1, current.level);
  if (highest === current.level) return current;
  const next = highest < RULES.levelThresholds.length ? RULES.levelThresholds[highest] : null;
  return { level: highest, score: current.score, next, progress: current.progress };
}

/** Harvested knowledge points on this farm. */
export function harvestedCount(farm: FarmSave): number {
  return Object.values(farm.harvests).reduce((a, b) => a + b, 0);
}

/**
 * §5.3: retention = share of the last RULES.retentionWindow due reviews answered right
 * first time. Fewer than that many answers gives null: there isn't enough evidence yet, and
 * pretending otherwise would unlock a farm on one lucky answer.
 */
export function retention(log: ReviewLogEntry[]): number | null {
  const window = log.slice(-RULES.retentionWindow);
  if (window.length < RULES.retentionWindow) return null;
  return window.filter((e) => e.right).length / window.length;
}

export interface SubjectGate {
  subject: Subject;
  level: number;
  harvested: number;
  /** null when there are not enough reviews to judge. */
  retention: number | null;
  /** Whether this subject satisfies its part of the gate at the given level/harvest marks. */
  ok: boolean;
  /** What is still missing, in the student's words. */
  missing: string[];
}

export interface Readiness {
  /** Every requirement met except the parent's confirmation. */
  ready: boolean;
  /** Everything met, including the parent's confirmation. */
  unlocked: boolean;
  /** Which path could satisfy the subject requirements ('main' or 'alternate'). */
  path: 'main' | 'alternate' | null;
  subjects: SubjectGate[];
  /** Retention over every subject's log, the number the report shows. */
  overallRetention: number | null;
  checkPassed: boolean;
  checkScore: string;
  parentConfirmed: boolean;
  /** What the panel lists as still to do (design doc §5.5: "还差什么"). */
  missing: string[];
}

export function readBySubject(log: ReviewLogEntry[]): Record<string, ReviewLogEntry[]> {
  const out: Record<string, ReviewLogEntry[]> = {};
  for (const e of log) {
    // A knowledge id carries its subject as its prefix: math-fraction-add-001 (§3.1).
    const subject = e.knowledgeId.split('-')[0];
    (out[subject] ??= []).push(e);
  }
  return out;
}

/**
 * The gate, evaluated live from the saved farm every time it is shown, so a farm that stops
 * being ready (a lapsed review) closes again instead of staying unlocked on an old snapshot.
 */
export function readiness(data: SaveData): Readiness {
  const farms = Object.values(data.farms);
  const bySubject = readBySubject(data.reviewLog);
  const subjects: SubjectGate[] = farms
    .map((farm) => {
      const info = levelOf(farm, data.cards);
      const ret = retention(bySubject[farm.subject] ?? []);
      return { subject: farm.subject, level: info.level, harvested: harvestedCount(farm), retention: ret, ok: false, missing: [] };
    })
    .sort((a, b) => b.level - a.level);

  const levelOk = (s: SubjectGate, minLevel: number, minHarvest: number) =>
    s.level >= minLevel && s.harvested >= minHarvest && (s.retention ?? 0) >= RULES.unlockRetention;

  // Main path: two subjects at Lv.4 with 6 harvested each (§5.3).
  const mainPair = subjects.length >= 2 && levelOk(subjects[0], RULES.unlockLevel, RULES.unlockHarvested) && levelOk(subjects[1], RULES.unlockLevel, RULES.unlockHarvested);
  // Alternate path: one subject far ahead, the other merely started (§5.3).
  const altPair =
    subjects.length >= 2 &&
    levelOk(subjects[0], RULES.altMainLevel, RULES.altMainHarvested) &&
    levelOk(subjects[1], RULES.altOtherLevel, RULES.altOtherHarvested);

  const path: Readiness['path'] = mainPair ? 'main' : altPair ? 'alternate' : null;
  // The level/harvest marks the met path asks for, so the panel can tick subjects and say
  // what the others still need.
  const marks = path === 'main' ? { level: RULES.unlockLevel, harvested: RULES.unlockHarvested } : path === 'alternate' ? { level: RULES.altOtherLevel, harvested: RULES.altOtherHarvested } : null;
  for (const s of subjects) {
    s.ok = !!marks && levelOk(s, marks.level, marks.harvested);
    if (!marks || s.ok) continue;
    if (s.level < marks.level) s.missing.push(`等级 ${s.level}/${marks.level}`);
    if (s.harvested < marks.harvested) s.missing.push(`收获 ${s.harvested}/${marks.harvested}`);
    if (s.retention === null) s.missing.push(`复习记录还差 ${RULES.retentionWindow} 次`);
    else if (s.retention < RULES.unlockRetention) s.missing.push(`保持率 ${Math.round(s.retention * 100)}%`);
  }

  const allLog = data.reviewLog;
  const overallRetention = retention(allLog);
  const checkPassed = data.comprehensive.passed;
  const unlocked = data.comprehensive.parentConfirmed && !!data.comprehensive.unlockedAt;

  const missing: string[] = [];
  if (subjects.length < 2) missing.push(`再开垦一门科目农场（现在 ${subjects.length} 门）`);
  if (!path) {
    missing.push(`两门科目都到 Lv.${RULES.unlockLevel}、各收获 ${RULES.unlockHarvested} 个知识点`);
    missing.push(`或者一门 Lv.${RULES.altMainLevel}、另一门 Lv.${RULES.altOtherLevel}（照顾偏科）`);
    missing.push(`每门保持率 ≥ ${Math.round(RULES.unlockRetention * 100)}%`);
  }
  if (!checkPassed) missing.push(`通过 ${RULES.readinessQuestions} 道准备度检查（正确率 ≥ ${Math.round(RULES.unlockCheckPass * 100)}%）`);
  if (!data.comprehensive.parentConfirmed) missing.push('请家长在家长端确认开启');

  const score = `${data.comprehensive.bestScore}/${data.comprehensive.questions || RULES.readinessQuestions}`;
  return {
    ready: !!path && checkPassed,
    unlocked,
    path,
    subjects,
    overallRetention,
    checkPassed,
    checkScore: score,
    parentConfirmed: data.comprehensive.parentConfirmed,
    missing: unlocked ? [] : missing,
  };
}
