/**
 * AnswerCheck — a pure helper. Compares what the student typed with the card's answer
 * without being unfair about it: spaces and full-width characters are ignored, a fraction
 * and its decimal value count as the same, and the variant's `accepts` list is honoured.
 */

const FULL_WIDTH_DIGITS = /[０-９．／－＋]/g;
const FULL_WIDTH_ASCII = /[\uFF01-\uFF5E]/g;

/** Normalise typing: full-width → half-width, no spaces, no trailing question mark. */
export function normalizeAnswer(s: string): string {
  return s
    .replace(FULL_WIDTH_DIGITS, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(FULL_WIDTH_ASCII, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .toLowerCase()
    .replace(/[\s　]/g, '')
    .replace(/[?？。]$/, '')
    .replace(/，/g, ',');
}

/** "3/5" → 0.6, "0.6" → 0.6, "1小时30分" → null (not a number). */
export function numericValue(s: string): number | null {
  const t = normalizeAnswer(s);
  const frac = /^(-?\d+)\/(-?\d+)$/.exec(t);
  if (frac) {
    const d = Number(frac[2]);
    return d === 0 ? null : Number(frac[1]) / d;
  }
  if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t);
  const hm = /^(\d+)小时(\d+)分$/.exec(t);
  if (hm) return Number(hm[1]) + Number(hm[2]) / 60;
  return null;
}

/** True when `given` matches the answer (or one of the accepted spellings, or the same value). */
export function isAnswerCorrect(given: string, answer: string, accepts: string[] = []): boolean {
  const g = normalizeAnswer(given);
  if (!g) return false;
  if (g === normalizeAnswer(answer)) return true;
  if (accepts.some((a) => g === normalizeAnswer(a))) return true;
  const gv = numericValue(g);
  if (gv === null) return false;
  return [answer, ...accepts].some((a) => {
    const av = numericValue(a);
    return av !== null && Math.abs(av - gv) < 1e-9;
  });
}
