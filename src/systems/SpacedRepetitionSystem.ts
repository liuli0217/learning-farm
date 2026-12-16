/**
 * SpacedRepetitionSystem — a pure module (request §四.3). It knows nothing about Phaser,
 * sprites or the DOM: it takes a card and a grade and returns the next card.
 *
 * Rules (request §三):
 *   good   : ease + 0.1 (cap 3.5); interval 1 → 3 → interval × ease
 *   hard   : ease − 0.15 (floor 1.3); interval × 1.3
 *   forgot : ease − 0.2 (floor 1.3); interval reset to 1, review again tomorrow
 * Dates are plain "YYYY-MM-DD" strings, compared as dates, so time zones can't shift a day.
 */
import { RULES } from './rules';
import type { CardState, Quality } from './types';

const pad = (n: number): string => String(n).padStart(2, '0');

/** "YYYY-MM-DD" for a local calendar date. */
export function dateString(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Parse "YYYY-MM-DD" as a local midnight; null when it isn't a date. */
export function parseDate(s: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(d.getTime()) ? null : d;
}

export function addDays(s: string, days: number): string {
  const d = parseDate(s) ?? new Date();
  d.setDate(d.getDate() + days);
  return dateString(d);
}

/** Whole days from `a` to `b` (b − a), by calendar date. */
export function daysBetween(a: string, b: string): number {
  const da = parseDate(a);
  const db = parseDate(b);
  if (!da || !db) return 0;
  const ms = db.getTime() - da.getTime();
  return Math.round(ms / 86400000);
}

export function todayString(): string {
  return dateString(new Date());
}

export function newCard(today: string): CardState {
  // A fresh seed is due tomorrow: it must be reviewed once before it can sprout.
  return { interval: 0, ease: RULES.easeStart, reps: 0, due: addDays(today, 1), lastQuality: null };
}

const round = (n: number): number => Math.round(n);
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

/**
 * The single scheduling function: (card, grade, today) → next card. Pure.
 * `reps` only ever grows on a successful review, which is why a forgotten crop never
 * loses a growth stage — it just stops where it is (request §一: crops never die).
 */
export function updateCard(card: CardState, quality: Quality, today: string): CardState {
  let { interval, ease, reps } = card;

  if (quality === 'good') {
    ease = clamp(ease + RULES.goodEaseDelta, RULES.easeMin, RULES.easeMax);
    if (reps === 0) interval = RULES.goodFirstInterval;
    else if (reps === 1) interval = RULES.goodSecondInterval;
    else interval = round(interval * ease);
    reps += 1;
  } else if (quality === 'hard') {
    ease = clamp(ease - RULES.hardEaseDelta, RULES.easeMin, RULES.easeMax);
    interval = reps === 0 ? RULES.goodFirstInterval : Math.max(1, round(interval * RULES.hardIntervalFactor));
    reps += 1;
  } else {
    ease = clamp(ease - RULES.forgotEaseDelta, RULES.easeMin, RULES.easeMax);
    interval = RULES.forgotInterval;
    // reps stays: the crop pauses, it doesn't retreat (request §一 + §三).
  }

  interval = clamp(interval, 1, RULES.maxInterval);
  return { interval, ease: Math.round(ease * 100) / 100, reps, due: addDays(today, interval), lastQuality: quality };
}

/** A card is due when its date is today or earlier (never a timestamp comparison). */
export function isDue(card: CardState, today: string): boolean {
  return daysBetween(card.due, today) >= 0;
}

/** Days until due; 0 = today, negative = late. */
export function daysUntilDue(card: CardState, today: string): number {
  return daysBetween(today, card.due);
}

/**
 * The crop stage that a card's state maps to (request §三): reps 0/1/2/≥3.
 * A harvest quiz that hasn't passed keeps a ripe crop at stage 2's look + "ready" flag.
 */
export function stageForReps(reps: number): 0 | 1 | 2 | 3 {
  if (reps <= 0) return 0;
  if (reps === 1) return 1;
  if (reps === 2) return 2;
  return 3;
}
