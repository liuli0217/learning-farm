/**
 * Data types for the A-stage farm. Mirrors the save structure in the request
 * (SaveData / CardState / PlotState) with a few additions marked below.
 */

export type Quality = 'good' | 'hard' | 'forgot';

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
  /** Day number the seed went in (for display only). */
  plantedDay: number;
}

/** Everything kept in localStorage (request §四.2), plus two additions of this build. */
export interface SaveData {
  version: number;
  lastSaved: number;
  totalPlayTime: number;
  farm: {
    coins: number;
    /** Added: seed satchets. A plant costs one; a harvest gives one back. */
    seeds: number;
    /** Decorations bought, by shop id. */
    decorations: string[];
    /** Harvested crops, knowledge id -> count. */
    harvests: Record<string, number>;
    plots: (PlotState | null)[];
  };
  cards: Record<string, CardState>;
  settings: { sfxVolume: number; bgmVolume: number };
  /** Added: how many days "sleep" has moved the farm clock. */
  dayOffset: number;
  /** Added: the first day the farm was opened, "YYYY-MM-DD" (for the day counter). */
  firstDay: string;
  /** Added: guided first run finished. */
  seenIntro: boolean;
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
  subject: 'math';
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
}
