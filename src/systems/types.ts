/**
 * Data types for the A-stage farm. Mirrors the save structure in the request
 * (SaveData / CardState / PlotState) with a few additions marked below.
 */

export type Quality = 'good' | 'hard' | 'forgot';

/** The subjects a student can keep a farm for (design doc §3.3). */
export type Subject = 'math' | 'english' | 'science';

/** One knowledge card's spaced-repetition state (request §三). */
export interface CardState {
  /** Current interval in days. */
  interval: number;
  /** Difficulty factor: starts at 2.5, floor 1.3, cap 3.5. */
  ease: number;
  /** Successful reviews so far — this also picks the crop's visual stage. */
  reps: number;
  /** Next due date, "YYYY-MM-DD" (compared as a date, not a timestamp). */
  due: string;
  lastQuality: Quality | null;
}

/** One plot of soil. */
export interface PlotState {
  knowledgeId: string;
  cropStage: 0 | 1 | 2 | 3;
  /** An uncorrected mistake is sitting on this plant. */
  hasBug: boolean;
  /** Lv.9 greenhouse: once per plant, delay the next review by three days. */
  greenhouseUsed?: boolean;
  /** Day number the seed went in (for display only). */
  plantedDay: number;
}

/** One answer on a due review, kept so retention can be measured (design doc §5.3). */
export interface ReviewLogEntry {
  /** Stable event id, so the server can append only new evidence. */
  id?: string;
  knowledgeId: string;
  day: number;
  /** True when the first answer was right (a hint or hesitation is still a hit here). */
  right: boolean;
  quality?: Quality;
}

/**
 * One subject's farm (design doc §3): its own plots, decorations, harvests, coins and seeds,
 * so "一人一科一农场" holds as data instead of a UI convention.
 */
export interface FarmSave {
  /** One farm per subject, ever (design doc §3.2); this is that unique key. */
  subject: Subject;
  coins: number;
  seeds: number;
  decorations: string[];
  harvests: Record<string, number>;
  plots: (PlotState | null)[];
  /** Highest level ever reached. Unlocks and badges never regress. */
  highestLevel?: number;
}

/** Everything kept in localStorage (request §四.2), plus this build's additions. */
export interface SaveData {
  version: number;
  lastSaved: number;
  totalPlayTime: number;
  /** The farm the student is in right now. */
  currentSubject: Subject;
  /** subject → its farm. The doc's UNIQUE(user_id, subject) as a map key. */
  farms: Record<string, FarmSave>;
  cards: Record<string, CardState>;
  settings: { sfxVolume: number; bgmVolume: number };
  /** Added: how many days "sleep" has moved the farm clock. */
  dayOffset: number;
  /** Added: the first day the farm was opened, "YYYY-MM-DD" (for the day counter). */
  firstDay: string;
  /** Added: guided first run finished. */
  seenIntro: boolean;
  /** Added: the last due reviews, newest last, capped at RULES.retentionWindow. */
  reviewLog: ReviewLogEntry[];
  /** Added: the readiness check of the comprehensive farm (design doc §5.5). */
  comprehensive: {
    /** Parent confirmed the readiness report; the gate is still judged live. */
    parentConfirmed: boolean;
    passed: boolean;
    bestScore: number;
    questions: number;
    /** Set when the parent approves; approval is permanent. */
    unlockedAt?: number | null;
    /** Snapshot of the report the parent approved. */
    conditionSnapshot?: Record<string, unknown> | null;
    points?: number;
    decorations?: string[];
  };
  /** Cross-subject project progress (design doc §5.6). */
  projectProgress?: Record<string, import('../../../shared/contracts.ts').ProjectProgress>;
  /** Earned project and subject badges. */
  earnedBadges?: string[];
}

export interface Variant {
  question: string;
  answer: string;
  /** Other spellings that count as right (e.g. 0.6 for 3/5). */
  accepts?: string[];
  /** Shown when the student is stuck, in the hint panel. */
  tip?: string;
}

export interface KnowledgeCard {
  id: string;
  subject: Subject;
  topic: string;
  /** Short idea shown on the knowledge card before planting. */
  idea: string;
  /** A worked example on the knowledge card. */
  example: string;
  difficulty: number;
  variants: Variant[];
}

export interface ShopItem {
  id: string;
  name: string;
  price: number;
  /** How many of this decoration the farm can hold (unused for seeds). */
  limit: number;
  blurb: string;
  /** Decorations are placed on the farm; a seed goes into the seed bag. */
  kind?: 'decor' | 'seed';
  /** Minimum farm level required before buying. */
  unlockLevel?: number;
}
