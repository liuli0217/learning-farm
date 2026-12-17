import { defaultSave, parseSave } from '../../src/systems/SaveSystem.ts';
import { addDays, todayString } from '../../src/systems/SpacedRepetitionSystem.ts';
import { harvestedCount, levelOf, readiness } from '../../src/systems/Progression.ts';
import { RULES } from '../../src/systems/rules.ts';
import type { CardState, FarmSave, ReviewLogEntry, SaveData, Subject } from '../../src/systems/types.ts';
import type { ParentProfileCard } from '../../shared/contracts.ts';
import type {
  CardRow,
  ComprehensiveRow,
  D1PreparedStatement,
  Env,
  FarmRow,
  PlantRow,
  ProfileRow,
  ProjectRow,
  ReviewRow,
} from './types.ts';

const SUBJECTS: Subject[] = ['math', 'english', 'science'];

export interface LoadedState {
  data: SaveData;
  profile: ProfileRow;
}

export interface SaveStateResult {
  ok: boolean;
  status: number;
  data?: SaveData;
  revision?: number;
  error?: string;
}

function parseJson<T>(value: string | null, fallback: T): T {
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function profileFromRow(row: ProfileRow) {
  return {
    id: row.id,
    displayName: row.display_name,
    avatar: row.avatar,
    grade: row.grade,
    dailyLimitMinutes: row.daily_limit_minutes,
    timezone: row.timezone,
  };
}

export async function loadProfileState(env: Env, profile: ProfileRow): Promise<LoadedState> {
  const [farms, plants, cards, reviews, comprehensive, projects] = await Promise.all([
    env.DB.prepare('SELECT * FROM subject_farms WHERE profile_id = ? ORDER BY subject').bind(profile.id).all<FarmRow>(),
    env.DB.prepare(
      'SELECT p.* FROM plants p JOIN subject_farms f ON f.id = p.farm_id WHERE f.profile_id = ? ORDER BY p.plot_index',
    ).bind(profile.id).all<PlantRow>(),
    env.DB.prepare('SELECT * FROM card_states WHERE profile_id = ?').bind(profile.id).all<CardRow>(),
    env.DB.prepare('SELECT * FROM review_events WHERE profile_id = ? ORDER BY created_at DESC LIMIT 60').bind(profile.id).all<ReviewRow>(),
    env.DB.prepare('SELECT * FROM comprehensive_unlocks WHERE profile_id = ?').bind(profile.id).first<ComprehensiveRow>(),
    env.DB.prepare('SELECT * FROM project_progress WHERE profile_id = ?').bind(profile.id).all<ProjectRow>(),
  ]);

  const base = defaultSave(profile.first_day || todayString());
  const data: SaveData = {
    ...base,
    currentSubject: (SUBJECTS.includes(profile.current_subject as Subject) ? profile.current_subject : 'math') as Subject,
    settings: parseJson(profile.settings_json, base.settings),
    dayOffset: Math.max(0, profile.day_offset | 0),
    firstDay: profile.first_day || base.firstDay,
    seenIntro: Boolean(profile.seen_intro),
    farms: {},
    cards: {},
    reviewLog: [],
    comprehensive: { ...base.comprehensive },
    projectProgress: { ...base.projectProgress },
    earnedBadges: [],
  };

  const byFarm: Record<string, PlantRow[]> = {};
  for (const plant of plants.results ?? []) (byFarm[plant.farm_id] ??= []).push(plant);
  for (const row of farms.results ?? []) {
    if (!SUBJECTS.includes(row.subject as Subject)) continue;
    const saved = parseJson<Partial<FarmSave>>(row.data_json, {});
    const farm: FarmSave = {
      subject: row.subject as Subject,
      coins: Math.max(0, Number(saved.coins ?? RULES.startCoins)),
      seeds: Math.max(0, Number(saved.seeds ?? RULES.startSeeds)),
      decorations: Array.isArray(saved.decorations) ? saved.decorations.filter((x): x is string => typeof x === 'string') : [],
      harvests: saved.harvests && typeof saved.harvests === 'object' ? saved.harvests : {},
      highestLevel: Math.max(1, Number(saved.highestLevel ?? row.level ?? 1)),
      plots: Array.from({ length: RULES.plotCount }, () => null),
    };
    for (const plant of byFarm[row.id] ?? []) {
      if (plant.plot_index < 0 || plant.plot_index >= farm.plots.length) continue;
      farm.plots[plant.plot_index] = {
        knowledgeId: plant.knowledge_id,
        cropStage: Math.min(3, Math.max(0, plant.crop_stage)) as 0 | 1 | 2 | 3,
        hasBug: Boolean(plant.has_bug),
        greenhouseUsed: Boolean(plant.greenhouse_used),
        plantedDay: plant.planted_day,
      };
    }
    data.farms[row.subject] = farm;
  }
  if (Object.keys(data.farms).length === 0) data.farms.math = base.farms.math;

  for (const row of cards.results ?? []) {
    data.cards[row.knowledge_id] = {
      interval: row.interval_days,
      ease: row.ease,
      reps: row.reps,
      due: row.due,
      lastQuality: row.last_quality === 'good' || row.last_quality === 'hard' || row.last_quality === 'forgot' ? row.last_quality : null,
    };
  }

  data.reviewLog = (reviews.results ?? [])
    .slice()
    .reverse()
    .map((row) => ({
      id: row.id,
      knowledgeId: row.knowledge_id,
      day: row.day,
      right: Boolean(row.right),
      quality: row.quality === 'good' || row.quality === 'hard' || row.quality === 'forgot' ? row.quality : undefined,
    }));

  if (comprehensive) {
    data.comprehensive = {
      parentConfirmed: Boolean(comprehensive.parent_confirmed),
      passed: Boolean(comprehensive.passed),
      bestScore: comprehensive.best_score,
      questions: comprehensive.questions,
      unlockedAt: comprehensive.unlocked_at,
      conditionSnapshot: parseJson(comprehensive.condition_snapshot, null),
      points: comprehensive.points,
      decorations: parseJson<string[]>(comprehensive.decorations_json, []),
    };
    data.earnedBadges = parseJson<string[]>(comprehensive.badges_json, []);
  }

  for (const row of projects.results ?? []) {
    data.projectProgress ??= {};
    data.projectProgress[row.project_id] = {
      status: row.status === 'completed' ? 'completed' : 'available',
      bestScore: row.best_score,
      questions: row.questions,
      completedAt: row.completed_at,
    };
  }

  return { data, profile: { ...profile, revision: profile.revision } };
}

function enforceMonotonic(previous: SaveData, next: SaveData): void {
  for (const [subject, prevFarm] of Object.entries(previous.farms)) {
    const farm = next.farms[subject];
    if (!farm) continue;
    farm.highestLevel = Math.max(prevFarm.highestLevel ?? 1, farm.highestLevel ?? 1, levelOf(farm, next.cards).level);
    for (const [knowledgeId, count] of Object.entries(prevFarm.harvests)) {
      if ((farm.harvests[knowledgeId] ?? 0) < count) farm.harvests[knowledgeId] = count;
    }
  }
  for (const [knowledgeId, prevCard] of Object.entries(previous.cards)) {
    const card = next.cards[knowledgeId];
    if (card) card.reps = Math.max(card.reps, prevCard.reps);
  }
}

export async function saveProfileState(
  env: Env,
  profile: ProfileRow,
  incoming: unknown,
  expectedRevision: number,
  allowParentFields = false,
  extraStatements: D1PreparedStatement[] = [],
): Promise<SaveStateResult> {
  if (profile.revision !== expectedRevision) {
    const latest = await loadProfileState(env, profile);
    return { ok: false, status: 409, error: '存档已经在另一台设备更新，请刷新后再试。', data: latest.data, revision: latest.profile.revision };
  }
  const previous = await loadProfileState(env, profile);
  const next = parseSave(JSON.stringify(incoming));
  enforceMonotonic(previous.data, next);
  if (!allowParentFields) {
    next.comprehensive.parentConfirmed = previous.data.comprehensive.parentConfirmed;
    next.comprehensive.unlockedAt = previous.data.comprehensive.unlockedAt;
    next.comprehensive.conditionSnapshot = previous.data.comprehensive.conditionSnapshot;
  }

  const now = Date.now();
  const revision = profile.revision + 1;
  const claim = await env.DB.prepare(
    'UPDATE student_profiles SET revision = ?, updated_at = ? WHERE id = ? AND revision = ?',
  )
    .bind(revision, now, profile.id, profile.revision)
    .run();
  if (Number(claim.meta?.changes ?? 0) !== 1) {
    const latest = await loadProfileState(env, profile);
    return { ok: false, status: 409, error: '存档已经在另一台设备更新，请刷新后再试。', data: latest.data, revision: latest.profile.revision };
  }

  const statements = [] as ReturnType<Env['DB']['prepare']>[];
  statements.push(
    env.DB.prepare(
      'UPDATE student_profiles SET current_subject = ?, settings_json = ?, day_offset = ?, first_day = ?, seen_intro = ?, updated_at = ? WHERE id = ?',
    ).bind(
      next.currentSubject,
      JSON.stringify(next.settings),
      next.dayOffset,
      next.firstDay,
      next.seenIntro ? 1 : 0,
      now,
      profile.id,
    ),
  );

  for (const subject of SUBJECTS) {
    const farm = next.farms[subject];
    if (!farm) continue;
    const farmId = `${profile.id}:${subject}`;
    const level = levelOf(farm, next.cards).level;
    farm.highestLevel = Math.max(farm.highestLevel ?? 1, level);
    const payload = {
      coins: farm.coins,
      seeds: farm.seeds,
      decorations: farm.decorations,
      harvests: farm.harvests,
      highestLevel: farm.highestLevel,
    };
    statements.push(
      env.DB.prepare(
        'INSERT INTO subject_farms (id, profile_id, subject, data_json, level, total_harvested, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(profile_id, subject) DO UPDATE SET data_json = excluded.data_json, level = excluded.level, total_harvested = excluded.total_harvested, updated_at = excluded.updated_at',
      ).bind(farmId, profile.id, subject, JSON.stringify(payload), farm.highestLevel, harvestedCount(farm), now, now),
    );
  }
  statements.push(env.DB.prepare('DELETE FROM plants WHERE farm_id IN (SELECT id FROM subject_farms WHERE profile_id = ?)').bind(profile.id));
  for (const subject of SUBJECTS) {
    const farm = next.farms[subject];
    if (!farm) continue;
    farm.plots.forEach((plot, index) => {
      if (!plot) return;
      statements.push(
        env.DB.prepare(
          'INSERT INTO plants (id, farm_id, knowledge_id, plot_index, crop_stage, has_bug, greenhouse_used, planted_day) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        ).bind(
          `${profile.id}:${subject}:${index}`,
          `${profile.id}:${subject}`,
          plot.knowledgeId,
          index,
          plot.cropStage,
          plot.hasBug ? 1 : 0,
          plot.greenhouseUsed ? 1 : 0,
          plot.plantedDay,
        ),
      );
    });
  }

  const oldCards = new Map((previous.data.cards ? Object.entries(previous.data.cards) : []).map(([id, card]) => [id, JSON.stringify(card)]));
  for (const [knowledgeId, card] of Object.entries(next.cards)) {
    const serialized = JSON.stringify(card);
    if (oldCards.get(knowledgeId) === serialized) continue;
    oldCards.delete(knowledgeId);
    statements.push(
      env.DB.prepare(
        'INSERT INTO card_states (profile_id, knowledge_id, interval_days, ease, reps, due, last_quality) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(profile_id, knowledge_id) DO UPDATE SET interval_days = excluded.interval_days, ease = excluded.ease, reps = excluded.reps, due = excluded.due, last_quality = excluded.last_quality',
      ).bind(profile.id, knowledgeId, card.interval, card.ease, card.reps, card.due, card.lastQuality),
    );
  }
  for (const knowledgeId of oldCards.keys()) {
    statements.push(env.DB.prepare('DELETE FROM card_states WHERE profile_id = ? AND knowledge_id = ?').bind(profile.id, knowledgeId));
  }

  const existingReviews = await env.DB.prepare('SELECT id FROM review_events WHERE profile_id = ?').bind(profile.id).all<{ id: string }>();
  const knownReviews = new Set((existingReviews.results ?? []).map((row) => row.id));
  for (const entry of next.reviewLog) {
    const id = entry.id ?? `review-${profile.id}-${entry.knowledgeId}-${entry.day}-${now}`;
    if (knownReviews.has(id)) continue;
    statements.push(
      env.DB.prepare(
        'INSERT OR IGNORE INTO review_events (id, profile_id, subject, knowledge_id, day, right, quality, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      ).bind(id, profile.id, entry.knowledgeId.split('-')[0], entry.knowledgeId, entry.day, entry.right ? 1 : 0, entry.quality ?? null, now),
    );
  }

  statements.push(
    env.DB.prepare(
      'INSERT INTO comprehensive_unlocks (profile_id, passed, best_score, questions, parent_confirmed, unlocked_at, condition_snapshot, points, decorations_json, badges_json, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(profile_id) DO UPDATE SET passed = excluded.passed, best_score = excluded.best_score, questions = excluded.questions, parent_confirmed = excluded.parent_confirmed, unlocked_at = excluded.unlocked_at, condition_snapshot = excluded.condition_snapshot, points = excluded.points, decorations_json = excluded.decorations_json, badges_json = excluded.badges_json, updated_at = excluded.updated_at',
    ).bind(
      profile.id,
      next.comprehensive.passed ? 1 : 0,
      next.comprehensive.bestScore,
      next.comprehensive.questions,
      next.comprehensive.parentConfirmed ? 1 : 0,
      next.comprehensive.unlockedAt ?? null,
      next.comprehensive.conditionSnapshot ? JSON.stringify(next.comprehensive.conditionSnapshot) : null,
      next.comprehensive.points ?? 0,
      JSON.stringify(next.comprehensive.decorations ?? []),
      JSON.stringify(next.earnedBadges ?? []),
      now,
    ),
  );

  for (const [projectId, progress] of Object.entries(next.projectProgress ?? {})) {
    statements.push(
      env.DB.prepare(
        'INSERT INTO project_progress (profile_id, project_id, status, best_score, questions, completed_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(profile_id, project_id) DO UPDATE SET status = excluded.status, best_score = excluded.best_score, questions = excluded.questions, completed_at = excluded.completed_at',
      ).bind(profile.id, projectId, progress.status, progress.bestScore, progress.questions, progress.completedAt),
    );
  }

  try {
    await env.DB.batch([...statements, ...extraStatements]);
  } catch (error) {
    // D1 batches are atomic, but the revision claim is a separate conditional write. Put it
    // back if the data batch fails so the student can retry with the same revision.
    await env.DB.prepare('UPDATE student_profiles SET revision = ? WHERE id = ? AND revision = ?')
      .bind(profile.revision, profile.id, revision)
      .run()
      .catch(() => undefined);
    throw error;
  }
  return { ok: true, status: 200, data: next, revision };
}

export function publicProfile(row: ProfileRow) {
  return profileFromRow(row);
}

export async function dashboardForProfile(env: Env, profile: ProfileRow): Promise<ParentProfileCard> {
  const state = await loadProfileState(env, profile);
  const gate = readiness(state.data);
  const levels = Object.fromEntries(
    SUBJECTS.map((subject) => [subject, subject === 'math' ? levelOf(state.data.farms.math, state.data.cards).level : state.data.farms[subject] ? levelOf(state.data.farms[subject], state.data.cards).level : 1]),
  ) as Record<Subject, number>;
  const today = addDays(todayString(), state.data.dayOffset);
  const dueReviews = Object.values(state.data.farms).reduce(
    (sum, farm) =>
      sum +
      farm.plots.reduce((n, plot) => {
        if (!plot || plot.hasBug || plot.cropStage >= RULES.stageRipe) return n;
        const card = state.data.cards[plot.knowledgeId];
        return card && card.due <= today ? n + 1 : n;
      }, 0),
    0,
  );
  const since = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const seven = await env.DB.prepare('SELECT COUNT(*) AS total, SUM(right) AS right_count FROM review_events WHERE profile_id = ? AND created_at >= ?')
    .bind(profile.id, since)
    .first<{ total: number; right_count: number | null }>();
  const localDate = localDateFor(profile.timezone);
  const usage = await env.DB.prepare('SELECT seconds FROM daily_usage WHERE profile_id = ? AND local_date = ?').bind(profile.id, localDate).first<{ seconds: number }>();
  const total = onlineReviewTotal(state.data.reviewLog);
  return {
    ...profileFromRow(profile),
    currentSubject: state.data.currentSubject,
    levels,
    dueReviews,
    harvested: Object.values(state.data.farms).reduce((sum, farm) => sum + harvestedCount(farm), 0),
    sevenDayCompletion: seven?.total ? (seven.right_count ?? 0) / seven.total : total ? state.data.reviewLog.filter((e) => e.right).length / total : 0,
    dailySeconds: usage?.seconds ?? 0,
    readiness: {
      unlocked: gate.unlocked,
      ready: gate.ready,
      path: gate.path,
      missing: gate.missing,
      checkScore: gate.checkScore,
      parentConfirmed: gate.parentConfirmed,
    },
  };
}

function onlineReviewTotal(log: ReviewLogEntry[]): number {
  return log.length;
}

export function localDateFor(timezone: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  } catch {
    return todayString();
  }
}

export async function addActiveSeconds(env: Env, profile: ProfileRow, seconds: number): Promise<{ dailySeconds: number; limitSeconds: number }> {
  const safe = Math.max(0, Math.min(120, Math.floor(seconds)));
  const localDate = localDateFor(profile.timezone);
  await env.DB.prepare(
    'INSERT INTO daily_usage (profile_id, local_date, seconds) VALUES (?, ?, ?) ON CONFLICT(profile_id, local_date) DO UPDATE SET seconds = seconds + excluded.seconds',
  ).bind(profile.id, localDate, safe).run();
  const row = await env.DB.prepare('SELECT seconds FROM daily_usage WHERE profile_id = ? AND local_date = ?').bind(profile.id, localDate).first<{ seconds: number }>();
  return { dailySeconds: row?.seconds ?? safe, limitSeconds: profile.daily_limit_minutes * 60 };
}

export async function approveComprehensive(env: Env, profile: ProfileRow): Promise<SaveStateResult> {
  const loaded = await loadProfileState(env, profile);
  const gate = readiness(loaded.data);
  if (!gate.ready) return { ok: false, status: 409, error: '准备度条件尚未全部满足。' };
  loaded.data.comprehensive.parentConfirmed = true;
  loaded.data.comprehensive.unlockedAt = Date.now();
  loaded.data.comprehensive.conditionSnapshot = {
    path: gate.path,
    subjects: gate.subjects,
    checkScore: gate.checkScore,
  };
  return saveProfileState(env, profile, loaded.data, profile.revision, true);
}
