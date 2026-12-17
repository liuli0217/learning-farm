/**
 * SaveSystem — localStorage first, with the exports the request asks for (request §四.2).
 *
 * - Every read is wrapped: a broken save returns DEFAULT_SAVE instead of crashing.
 * - The blob carries `version`; a different version is migrated or reset.
 * - When localStorage is unavailable (private mode), it falls back to memory and reports
 *   `persistent: false` so the UI can say "本次进度不会保存".
 * - `save(data)` / `load()` are the only surface, so swapping in IndexedDB later changes
 *   nothing outside this file.
 */
import { RULES } from './rules';
import { todayString } from './SpacedRepetitionSystem';
import type { FarmSave, ReviewLogEntry, SaveData, Subject } from './types';
import { COMPREHENSIVE_PROJECTS } from '../../../shared/projects.ts';

export const SAVE_KEY = 'subject-farm.save.v2';
export const SAVE_VERSION = 2;
export const SAVE_SLOTS = 4;
export const PROFILE_CACHE_PREFIX = 'learning-farm.profile.';
export const OFFLINE_PROFILE_KEY = 'learning-farm.offline-profile';

/** A farm as a v1 save kept it (one farm, no subjects). */
interface LegacyFarm {
  coins?: number;
  seeds?: number;
  decorations?: string[];
  harvests?: Record<string, number>;
  plots?: unknown[];
  highestLevel?: number;
}

export function emptyFarm(subject: Subject): FarmSave {
  return {
    subject,
    coins: RULES.startCoins,
    seeds: RULES.startSeeds,
    decorations: [],
    harvests: {},
    plots: Array.from({ length: RULES.plotCount }, () => null),
    highestLevel: 1,
  };
}

export function defaultSave(today = todayString()): SaveData {
  return {
    version: SAVE_VERSION,
    lastSaved: 0,
    totalPlayTime: 0,
    currentSubject: 'math',
    farms: { math: emptyFarm('math') },
    cards: {},
    settings: { sfxVolume: 0.6, bgmVolume: 0.3 },
    dayOffset: 0,
    firstDay: today,
    seenIntro: false,
    reviewLog: [],
    comprehensive: {
      parentConfirmed: false,
      passed: false,
      bestScore: 0,
      questions: 0,
      unlockedAt: null,
      conditionSnapshot: null,
      points: 0,
      decorations: [],
    },
    projectProgress: Object.fromEntries(
      COMPREHENSIVE_PROJECTS.map((p) => [p.id, { status: 'available' as const, bestScore: 0, questions: p.steps.length, completedAt: null }]),
    ),
    earnedBadges: [],
  };
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function probe(): StorageLike | null {
  try {
    const s = globalThis.localStorage;
    if (!s) return null;
    const k = '__farm_probe__';
    s.setItem(k, '1');
    s.removeItem(k);
    return s;
  } catch {
    return null;
  }
}

class SaveSystem {
  private store: StorageLike | null = probe();
  private memory: string | null = null;
  private activeKey = SAVE_KEY;
  /** False when writing to localStorage isn't possible: progress lives only in memory. */
  readonly persistent = this.store !== null;
  private writes = 0;
  private remoteSync: ((data: SaveData) => void) | null = null;

  /** How many times a save has been written (the self-test watches this). */
  get writeCount(): number {
    return this.writes;
  }

  save(data: SaveData): SaveData {
    const next: SaveData = { ...data, version: SAVE_VERSION, lastSaved: Date.now() };
    const text = JSON.stringify(next);
    this.writes += 1;
    if (this.store) {
      try {
        this.store.setItem(this.activeKey, text);
      } catch {
        // Quota or a revoked permission: keep going in memory.
        this.store = null;
        this.memory = text;
      }
    } else {
      this.memory = text;
    }
    this.remoteSync?.(next);
    return next;
  }

  setRemoteSync(sync: ((data: SaveData) => void) | null): void {
    this.remoteSync = sync;
  }

  load(): SaveData {
    const raw = this.store ? this.safeGet() : this.memory;
    if (!raw) return defaultSave();
    return parseSave(raw);
  }

  /** Forget the save (used by the "重新开始" button). */
  clear(): void {
    this.memory = null;
    if (this.store) {
      try {
        this.store.removeItem(this.activeKey);
      } catch {
        /* ignore */
      }
    }
  }

  /** Use a profile-scoped cache so two children on one device never share a game. */
  useProfile(profileId: string): void {
    this.activeKey = `${PROFILE_CACHE_PREFIX}${profileId}`;
    this.memory = null;
  }

  useLocalSlot(): void {
    this.activeKey = SAVE_KEY;
    this.memory = null;
  }

  cacheKey(profileId: string): string {
    return `${PROFILE_CACHE_PREFIX}${profileId}`;
  }

  hasProfileCache(profileId: string): boolean {
    return this.store?.getItem(this.cacheKey(profileId)) != null || (this.activeKey === this.cacheKey(profileId) && this.memory != null);
  }

  clearProfileCache(profileId: string): void {
    if (!this.store) return;
    try {
      this.store.removeItem(this.cacheKey(profileId));
    } catch {
      /* ignore */
    }
  }

  loadLegacy(): SaveData | null {
    try {
      const raw = this.store?.getItem(SAVE_KEY) ?? null;
      return raw ? parseSave(raw) : null;
    } catch {
      return null;
    }
  }

  clearLegacy(): void {
    if (!this.store) return;
    try {
      this.store.removeItem(SAVE_KEY);
    } catch {
      /* ignore */
    }
  }

  rememberOfflineProfile(profile: unknown): void {
    try {
      this.store?.setItem(OFFLINE_PROFILE_KEY, JSON.stringify(profile));
    } catch {
      /* ignore */
    }
  }

  loadOfflineProfile<T>(): T | null {
    try {
      const raw = this.store?.getItem(OFFLINE_PROFILE_KEY);
      return raw ? (JSON.parse(raw) as T) : null;
    } catch {
      return null;
    }
  }

  clearOfflineProfile(): void {
    try {
      this.store?.removeItem(OFFLINE_PROFILE_KEY);
    } catch {
      /* ignore */
    }
  }

  private safeGet(): string | null {
    try {
      return this.store?.getItem(this.activeKey) ?? null;
    } catch {
      return null;
    }
  }
}

/** Parse and repair a save; anything unreadable becomes the default save. */
export function parseSave(raw: string): SaveData {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return defaultSave();
  }
  if (!parsed || typeof parsed !== 'object') return defaultSave();
  const data = parsed as Partial<SaveData> & { version?: number; farm?: LegacyFarm };
  if (data.version !== SAVE_VERSION) {
    // v1 shipped one farm with no subjects. Its progress is real work, so it is carried into
    // the maths farm rather than discarded: the v1 bank was grade-4 maths only.
    return migrate(data);
  }
  return repair(data);
}

function migrate(old: Partial<SaveData> & { farm?: LegacyFarm }): SaveData {
  const base = defaultSave();
  if (!old.farm) return base;
  // The v1 blob has the same shape as one farm, so the same repair is reused on it.
  const one = repairFarm(old.farm, 'math');
  return {
    ...base,
    cards: repairCards(old.cards),
    dayOffset: Math.max(0, typeof old.dayOffset === 'number' ? old.dayOffset | 0 : 0),
    totalPlayTime: Math.max(0, typeof old.totalPlayTime === 'number' ? old.totalPlayTime : 0),
    seenIntro: Boolean(old.seenIntro),
    firstDay: typeof old.firstDay === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(old.firstDay) ? old.firstDay : base.firstDay,
    farms: { math: one },
    currentSubject: 'math',
    settings: {
      sfxVolume: Math.min(1, Math.max(0, typeof old.settings?.sfxVolume === 'number' ? old.settings.sfxVolume : base.settings.sfxVolume)),
      bgmVolume: Math.min(1, Math.max(0, typeof old.settings?.bgmVolume === 'number' ? old.settings.bgmVolume : base.settings.bgmVolume)),
    },
  };
}

const num = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

/** Fill missing fields, drop nonsense numbers, keep the student's real progress. */
function repair(d: Partial<SaveData>): SaveData {
  const base = defaultSave();
  const projects = { ...base.projectProgress };
  for (const [projectId, progress] of Object.entries(d.projectProgress ?? {})) {
    if (!projects[projectId] || !progress || typeof progress !== 'object') continue;
    projects[projectId] = {
      status: progress.status === 'completed' ? 'completed' : 'available',
      bestScore: Math.max(0, num(progress.bestScore, 0) | 0),
      questions: Math.max(1, num(progress.questions, projects[projectId].questions) | 0),
      completedAt: progress.completedAt == null ? null : Math.max(0, num(progress.completedAt, 0)),
    };
  }
  const farms: Record<string, FarmSave> = {};
  for (const [subject, farm] of Object.entries(d.farms ?? {})) {
    if (!SUBJECT_IDS.includes(subject) || !farm || typeof farm !== 'object') continue;
    farms[subject] = repairFarm(farm as unknown as LegacyFarm, subject as Subject);
  }
  if (Object.keys(farms).length === 0) farms.math = emptyFarm('math');
  const currentSubject = (SUBJECT_IDS.includes(d.currentSubject ?? '') ? d.currentSubject : Object.keys(farms)[0]) as Subject;
  const log: ReviewLogEntry[] = (Array.isArray(d.reviewLog) ? d.reviewLog : [])
    .filter((e): e is ReviewLogEntry => !!e && typeof e === 'object' && typeof e.knowledgeId === 'string')
    .map((e) => ({
      id: typeof e.id === 'string' && e.id ? e.id : `legacy-${e.knowledgeId}-${num(e.day, 1)}-${Math.random().toString(36).slice(2, 8)}`,
      knowledgeId: e.knowledgeId,
      day: num(e.day, 1),
      right: Boolean(e.right),
      quality: e.quality === 'good' || e.quality === 'hard' || e.quality === 'forgot' ? e.quality : undefined,
    }));
  const comp = d.comprehensive ?? ({} as SaveData['comprehensive']);
  return {
    version: SAVE_VERSION,
    lastSaved: num(d.lastSaved, 0),
    totalPlayTime: Math.max(0, num(d.totalPlayTime, 0)),
    currentSubject,
    farms,
    cards: repairCards(d.cards),
    settings: {
      sfxVolume: Math.min(1, Math.max(0, num(d.settings?.sfxVolume, base.settings.sfxVolume))),
      bgmVolume: Math.min(1, Math.max(0, num(d.settings?.bgmVolume, base.settings.bgmVolume))),
    },
    dayOffset: Math.max(0, num(d.dayOffset, 0) | 0),
    firstDay: typeof d.firstDay === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d.firstDay) ? d.firstDay : base.firstDay,
    seenIntro: Boolean(d.seenIntro),
    reviewLog: trimReviewLog(log),
    comprehensive: {
      parentConfirmed: Boolean(comp.parentConfirmed),
      passed: Boolean(comp.passed),
      bestScore: Math.max(0, num(comp.bestScore, 0) | 0),
      questions: Math.max(0, num(comp.questions, 0) | 0),
      unlockedAt: comp.unlockedAt == null ? null : Math.max(0, num(comp.unlockedAt, 0)),
      conditionSnapshot: comp.conditionSnapshot && typeof comp.conditionSnapshot === 'object' ? comp.conditionSnapshot : null,
      points: Math.max(0, num(comp.points, 0) | 0),
      decorations: Array.isArray(comp.decorations) ? [...new Set(comp.decorations.filter((x): x is string => typeof x === 'string'))] : [],
    },
    projectProgress: projects,
    earnedBadges: Array.isArray(d.earnedBadges) ? [...new Set(d.earnedBadges.filter((x): x is string => typeof x === 'string'))] : [],
  };
}

const SUBJECT_IDS = ['math', 'english', 'science'];

function repairFarm(farm: LegacyFarm, subject: Subject): FarmSave {
  const base = emptyFarm(subject);
  const plots = Array.isArray(farm.plots) ? farm.plots.slice(0, RULES.plotCount) : [];
  const fixedPlots = Array.from({ length: RULES.plotCount }, (_, i) => {
    const p = plots[i] as { knowledgeId?: unknown; cropStage?: unknown; hasBug?: unknown; greenhouseUsed?: unknown; plantedDay?: unknown } | null | undefined;
    if (!p || typeof p !== 'object' || typeof p.knowledgeId !== 'string') return null;
    return {
      knowledgeId: p.knowledgeId,
      cropStage: (Math.min(3, Math.max(0, num(p.cropStage, 0))) | 0) as 0 | 1 | 2 | 3,
      hasBug: Boolean(p.hasBug),
      greenhouseUsed: Boolean(p.greenhouseUsed),
      plantedDay: num(p.plantedDay, 1),
    };
  });
  const decorations = Array.isArray(farm.decorations) ? farm.decorations.filter((x): x is string => typeof x === 'string') : [];
  const harvests: Record<string, number> = {};
  for (const [k, v] of Object.entries(farm.harvests ?? {})) {
    if (typeof v === 'number' && v > 0) harvests[k] = v;
  }
  return {
    subject,
    coins: Math.max(0, num(farm.coins, base.coins)),
    seeds: Math.max(0, num(farm.seeds, base.seeds)),
    decorations,
    harvests,
    plots: fixedPlots,
    highestLevel: Math.min(12, Math.max(1, num(farm.highestLevel, 1) | 0)),
  };
}

function repairCards(cards: SaveData['cards'] | undefined): SaveData['cards'] {
  const base = defaultSave();
  const out: SaveData['cards'] = {};
  for (const [id, c] of Object.entries(cards ?? {})) {
    if (!c || typeof c !== 'object') continue;
    const due = typeof c.due === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(c.due) ? c.due : base.firstDay;
    out[id] = {
      interval: Math.max(0, num(c.interval, 0)),
      ease: Math.min(RULES.easeMax, Math.max(RULES.easeMin, num(c.ease, RULES.easeStart))),
      reps: Math.max(0, num(c.reps, 0) | 0),
      due,
      lastQuality: c.lastQuality === 'good' || c.lastQuality === 'hard' || c.lastQuality === 'forgot' ? c.lastQuality : null,
    };
  }
  return out;
}

export const saveSystem = new SaveSystem();

/** Keep the latest 20 due-review answers for every subject, not a global 20. */
export function trimReviewLog(entries: ReviewLogEntry[]): ReviewLogEntry[] {
  const kept: ReviewLogEntry[] = [];
  const counts: Record<string, number> = {};
  for (let i = entries.length - 1; i >= 0; i--) {
    const subject = entries[i].knowledgeId.split('-')[0] || 'unknown';
    const seen = counts[subject] ?? 0;
    if (seen >= RULES.retentionWindow) continue;
    counts[subject] = seen + 1;
    kept.push(entries[i]);
  }
  return kept.reverse();
}
