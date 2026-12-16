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
import type { SaveData } from './types';

export const SAVE_KEY = 'subject-farm.save.v1';
export const SAVE_VERSION = 1;
export const SAVE_SLOTS = 4;

export function defaultSave(today = todayString()): SaveData {
  return {
    version: SAVE_VERSION,
    lastSaved: 0,
    totalPlayTime: 0,
    farm: {
      coins: RULES.startCoins,
      seeds: RULES.startSeeds,
      decorations: [],
      harvests: {},
      plots: Array.from({ length: RULES.plotCount }, () => null),
    },
    cards: {},
    settings: { sfxVolume: 0.6, bgmVolume: 0.3 },
    dayOffset: 0,
    firstDay: today,
    seenIntro: false,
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
  /** False when writing to localStorage isn't possible: progress lives only in memory. */
  readonly persistent = this.store !== null;
  private writes = 0;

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
        this.store.setItem(SAVE_KEY, text);
      } catch {
        // Quota or a revoked permission: keep going in memory.
        this.store = null;
        this.memory = text;
      }
    } else {
      this.memory = text;
    }
    return next;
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
        this.store.removeItem(SAVE_KEY);
      } catch {
        /* ignore */
      }
    }
  }

  private safeGet(): string | null {
    try {
      return this.store?.getItem(SAVE_KEY) ?? null;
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
  const data = parsed as Partial<SaveData>;
  if (data.version !== SAVE_VERSION) {
    // Version 0 (or anything older) never shipped a public schema: start clean rather than
    // half-migrating shapes we can't trust.
    return migrate(data);
  }
  return repair(data);
}

function migrate(_old: Partial<SaveData>): SaveData {
  return defaultSave();
}

/** Fill missing fields, drop nonsense numbers, keep the student's real progress. */
function repair(d: Partial<SaveData>): SaveData {
  const base = defaultSave();
  const num = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
  const farm = (d.farm ?? {}) as Partial<SaveData['farm']>;
  const plots = Array.isArray(farm.plots) ? farm.plots.slice(0, RULES.plotCount) : [];
  const fixedPlots = Array.from({ length: RULES.plotCount }, (_, i) => {
    const p = plots[i];
    if (!p || typeof p !== 'object' || typeof p.knowledgeId !== 'string') return null;
    return {
      knowledgeId: p.knowledgeId,
      cropStage: (Math.min(3, Math.max(0, num(p.cropStage, 0))) | 0) as 0 | 1 | 2 | 3,
      hasBug: Boolean(p.hasBug),
      plantedDay: num(p.plantedDay, 1),
    };
  });
  const cards: SaveData['cards'] = {};
  for (const [id, c] of Object.entries(d.cards ?? {})) {
    if (!c || typeof c !== 'object') continue;
    const due = typeof c.due === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(c.due) ? c.due : base.firstDay;
    cards[id] = {
      interval: Math.max(0, num(c.interval, 0)),
      ease: Math.min(RULES.easeMax, Math.max(RULES.easeMin, num(c.ease, RULES.easeStart))),
      reps: Math.max(0, num(c.reps, 0) | 0),
      due,
      lastQuality: c.lastQuality === 'good' || c.lastQuality === 'hard' || c.lastQuality === 'forgot' ? c.lastQuality : null,
    };
  }
  const decorations = Array.isArray(farm.decorations) ? farm.decorations.filter((x): x is string => typeof x === 'string') : [];
  const harvests: Record<string, number> = {};
  for (const [k, v] of Object.entries(farm.harvests ?? {})) {
    if (typeof v === 'number' && v > 0) harvests[k] = v;
  }
  return {
    version: SAVE_VERSION,
    lastSaved: num(d.lastSaved, 0),
    totalPlayTime: Math.max(0, num(d.totalPlayTime, 0)),
    farm: {
      coins: Math.max(0, num(farm.coins, base.farm.coins)),
      seeds: Math.max(0, num(farm.seeds, base.farm.seeds)),
      decorations,
      harvests,
      plots: fixedPlots,
    },
    cards,
    settings: {
      sfxVolume: Math.min(1, Math.max(0, num(d.settings?.sfxVolume, base.settings.sfxVolume))),
      bgmVolume: Math.min(1, Math.max(0, num(d.settings?.bgmVolume, base.settings.bgmVolume))),
    },
    dayOffset: Math.max(0, num(d.dayOffset, 0) | 0),
    firstDay: typeof d.firstDay === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d.firstDay) ? d.firstDay : base.firstDay,
    seenIntro: Boolean(d.seenIntro),
  };
}

export const saveSystem = new SaveSystem();
