/**
 * Every number that shapes play lives here, and app/MECHANICS.md repeats them with their
 * source. The scheduler follows request §三 exactly; the rest is marked as this build's
 * estimate in the sheet.
 */
import type { Quality } from './types';

export const RULES = {
  // --- spaced repetition (request §三) ---
  easeStart: 2.5,
  easeMin: 1.3,
  easeMax: 3.5,
  goodEaseDelta: 0.1,
  hardEaseDelta: 0.15,
  forgotEaseDelta: 0.2,
  goodFirstInterval: 1,
  goodSecondInterval: 3,
  hardIntervalFactor: 1.3,
  forgotInterval: 1,
  maxInterval: 365,
  /** Answering slower than this counts as "hesitated" → the review is graded hard. */
  hesitationMs: 12000,

  // --- farm economy ---
  startCoins: 60,
  startSeeds: 3,
  /** Story §二 day 7: a harvest pays 50 coins. */
  harvestCoins: 50,
  harvestSeeds: 1,
  harvestQuizLength: 3,
  /** Seeds granted when the farm is empty and the student has none left, so nobody is stuck. */
  pitySeeds: 1,
  /** A seed can also be bought outright, so the shop answers "种子不能购买吗". */
  seedPrice: 25,

  // --- crops ---
  plotCount: 6,
  stageSeed: 0,
  stageSprout: 1,
  stageBud: 2,
  stageRipe: 3,

  // --- input and camera (request §四.6) ---
  worldWidth: 800,
  worldHeight: 600,
  walkSpeed: 190,
  minX: 80,
  maxX: 720,
  minY: 168,
  maxY: 505,
  /** A crop is watered or harvested from closer than this; from further away, walk first. */
  reach: 130,
  /** Each press of the "sleep" button moves the farm clock this many days. */
  daysPerSleep: 1,

  // --- multi-subject farms and levels (design doc §3, §4) ---
  /** A farm's score: harvests count once, mastered plants count twice (§4.1). */
  harvestWeight: 1,
  masteryWeight: 2,
  /** One plant's contribution is capped, so one long-lived card can't carry a farm (§4.1). */
  masteryRepCap: 5,
  /** A plant contributes min(reps, cap) × ease / this. */
  masteryEaseDiv: 2.5,
  /** Level 1 is free; levels 2-12 need farm_score above these thresholds (§4.2). */
  levelThresholds: [0, 5, 15, 30, 50, 80, 120, 170, 230, 300, 380, 470],

  // --- comprehensive farm readiness (design doc §5.3) ---
  /** Main path: two subject farms at this level… */
  unlockLevel: 4,
  /** …each with this many harvested knowledge points… */
  unlockHarvested: 6,
  /** …and this retention (correct share of recent due reviews)… */
  unlockRetention: 0.6,
  /** …plus the mixed readiness check scoring at least this share. */
  unlockCheckPass: 0.8,
  /** The readiness check is this many mixed questions. */
  readinessQuestions: 5,
  /** Alternate path for a one-sided student: one subject far ahead, the other started (§5.3). */
  altMainLevel: 7,
  altOtherLevel: 3,
  altMainHarvested: 6,
  altOtherHarvested: 4,
  /** Recent due reviews that count towards retention; older answers are forgotten on purpose. */
  retentionWindow: 20,
} as const;

export const QUALITY_LABEL: Record<Quality, string> = {
  good: '记住了',
  hard: '有点模糊',
  forgot: '忘记了',
};
