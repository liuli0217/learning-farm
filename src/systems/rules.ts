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
} as const;

export const QUALITY_LABEL: Record<Quality, string> = {
  good: '记住了',
  hard: '有点模糊',
  forgot: '忘记了',
};
