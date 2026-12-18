import assert from 'node:assert/strict';
import test from 'node:test';
import { FarmStore } from '../../src/systems/FarmStore.ts';
import { defaultSave, emptyFarm, trimReviewLog } from '../../src/systems/SaveSystem.ts';
import { levelFor, levelOf, readiness, unlocksForLevel } from '../../src/systems/Progression.ts';
import { addDays } from '../../src/systems/SpacedRepetitionSystem.ts';
import { isAnswerCorrect, normalizeAnswer } from '../../src/systems/AnswerCheck.ts';
import { KNOWLEDGE_CARDS } from '../../src/data/knowledgeCards.ts';
import { newFamilyCode, hashPassword, verifyPassword, createSelectionToken, verifySelectionToken } from '../src/auth.ts';
import { decryptTotpSecret, encryptTotpSecret, totpCodeForSecret, verifyTotp } from '../src/totp.ts';
import { sendVerificationEmail } from '../src/mail.ts';
import type { Env } from '../src/types.ts';
import type { ReviewLogEntry, SaveData, Subject } from '../../src/systems/types.ts';

function reviews(subject: Subject, count = 20, right = true): ReviewLogEntry[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `${subject}-review-${i}`,
    knowledgeId: `${subject}-fraction-add-001`,
    day: i + 1,
    right,
    quality: right ? 'good' : 'forgot',
  }));
}

function farmAt(subject: Subject, level: number, harvested: number): SaveData {
  const data = defaultSave('2026-01-01');
  data.farms = { [subject]: emptyFarm(subject) };
  data.farms[subject].highestLevel = level;
  const ids = KNOWLEDGE_CARDS.filter((card) => card.subject === subject).map((card) => card.id);
  ids.slice(0, harvested).forEach((id, i) => {
    data.farms[subject].harvests[id] = 1;
    data.cards[id] = { interval: 3, ease: 2.5, reps: 3, due: `2026-01-${String(i + 2).padStart(2, '0')}`, lastQuality: 'good' };
  });
  return data;
}

function twoFarmData(mathLevel: number, englishLevel: number, mathHarvest = 6, englishHarvest = 6): SaveData {
  const data = defaultSave('2026-01-01');
  data.farms = { math: emptyFarm('math'), english: emptyFarm('english') };
  data.farms.math.highestLevel = mathLevel;
  data.farms.english.highestLevel = englishLevel;
  for (const [subject, count] of [['math', mathHarvest], ['english', englishHarvest]] as const) {
    const ids = KNOWLEDGE_CARDS.filter((card) => card.subject === subject).map((card) => card.id);
    ids.slice(0, count).forEach((id) => {
      data.farms[subject].harvests[id] = 1;
      data.cards[id] = { interval: 3, ease: 2.5, reps: 3, due: '2026-01-10', lastQuality: 'good' };
    });
  }
  data.reviewLog = [...reviews('math'), ...reviews('english')];
  data.comprehensive.passed = true;
  data.comprehensive.bestScore = 4;
  data.comprehensive.questions = 5;
  return data;
}

test('review log keeps 20 entries per subject, not 20 globally', () => {
  const entries = [...reviews('math', 30), ...reviews('english', 30)];
  const trimmed = trimReviewLog(entries);
  assert.equal(trimmed.filter((e) => e.knowledgeId.startsWith('math-')).length, 20);
  assert.equal(trimmed.filter((e) => e.knowledgeId.startsWith('english-')).length, 20);
  assert.equal(trimmed.at(-1)?.id, 'english-review-29');
});

test('level never regresses below the historical high-water mark', () => {
  const data = defaultSave('2026-01-01');
  data.farms.math.highestLevel = 7;
  assert.equal(levelFor(0).level, 1);
  assert.equal(levelOf(data.farms.math, data.cards).level, 7);
});

test('level unlocks match the design milestones', () => {
  assert.equal(unlocksForLevel(1).plotCount, 3);
  assert.equal(unlocksForLevel(2).plotCount, 6);
  assert.equal(unlocksForLevel(3).flowerbed, true);
  assert.equal(unlocksForLevel(5).alternateCrop, true);
  assert.equal(unlocksForLevel(7).path, true);
  assert.equal(unlocksForLevel(9).greenhouse, true);
  assert.equal(unlocksForLevel(12).harvestBadge, true);
});

test('greenhouse preserves one plant once for three days', () => {
  const data = defaultSave('2026-01-01');
  data.farms.math.highestLevel = 9;
  const cardId = KNOWLEDGE_CARDS.find((card) => card.subject === 'math')!.id;
  data.cards[cardId] = { interval: 2, ease: 2.5, reps: 1, due: '2026-01-10', lastQuality: 'good' };
  data.farms.math.plots[0] = { knowledgeId: cardId, cropStage: 1, hasBug: false, plantedDay: 1 };
  const store = new FarmStore(data);
  assert.equal(store.preserve(0).ok, true);
  assert.equal(store.data.cards[cardId].due, addDays('2026-01-10', 3));
  assert.equal(store.preserve(0).ok, false);
});

test('main readiness path needs two Lv.4 farms, retention, check, and parent approval', () => {
  const data = twoFarmData(4, 4);
  const beforeParent = readiness(data);
  assert.equal(beforeParent.path, 'main');
  assert.equal(beforeParent.ready, true);
  assert.equal(beforeParent.unlocked, false);
  data.comprehensive.parentConfirmed = true;
  data.comprehensive.unlockedAt = 1;
  const unlocked = readiness(data);
  assert.equal(unlocked.unlocked, true);

  data.reviewLog = [];
  assert.equal(readiness(data).unlocked, true, 'approval stays permanent after retention drops');
});

test('alternate readiness path supports one strong and one starter subject', () => {
  const data = twoFarmData(7, 3, 6, 4);
  const gate = readiness(data);
  assert.equal(gate.path, 'alternate');
  assert.equal(gate.ready, true);
});

test('readiness questions only come from harvested knowledge', () => {
  const data = twoFarmData(4, 4, 1, 1);
  const store = new FarmStore(data);
  const harvested = new Set(Object.values(data.farms).flatMap((farm) => Object.keys(farm.harvests)));
  const questions = store.readinessCheck();
  assert.equal(questions.length, 5);
  assert.ok(questions.every((question) => harvested.has(question.knowledgeId)));
});

test('project completion pays its reward only once', () => {
  const data = twoFarmData(4, 4);
  data.comprehensive.parentConfirmed = true;
  data.comprehensive.unlockedAt = 1;
  const store = new FarmStore(data);
  const first = store.submitProject('weather-record', 4);
  assert.equal(first.passed, true);
  assert.equal(store.data.comprehensive.points, 40);
  store.submitProject('weather-record', 5);
  assert.equal(store.data.comprehensive.points, 40);
  assert.equal(store.data.projectProgress?.['weather-record'].status, 'completed');
});

test('answers normalize casing, spaces, full-width digits, and equivalent fractions', () => {
  assert.equal(normalizeAnswer(' ＢＯＯＫＳ '), 'books');
  assert.equal(isAnswerCorrect('Books', 'books'), true);
  assert.equal(isAnswerCorrect('３／５', '0.6'), true);
  assert.equal(isAnswerCorrect(' 蒸发。', '蒸发'), true);
  assert.equal(isAnswerCorrect('12', '12'), true);
  assert.equal(isAnswerCorrect('13', '12'), false);
});

test('parent password hashing and selection tokens verify without exposing the secret', async () => {
  const env = { AUTH_SECRET: 'test-secret-with-enough-entropy' } as Env;
  const stored = await hashPassword('correct horse battery staple');
  assert.notEqual(stored, 'correct horse battery staple');
  assert.equal(await verifyPassword('correct horse battery staple', stored), true);
  assert.equal(await verifyPassword('wrong password', stored), false);

  const token = await createSelectionToken(env, 'usr_parent');
  assert.equal(await verifySelectionToken(env, token), 'usr_parent');
  assert.equal(await verifySelectionToken(env, `${token}x`), null);
  const code = await newFamilyCode(env);
  assert.equal(code.code.length, 8);
  assert.ok(code.expiresAt > Date.now());
});

test('TOTP matches RFC 6238 SHA-1 vectors and secrets are encrypted at rest', async () => {
  const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
  assert.equal(await totpCodeForSecret(secret, 59_000), '287082');
  assert.equal(await totpCodeForSecret(secret, 1_111_111_109_000), '081804');
  assert.equal(await totpCodeForSecret(secret, 1_234_567_890_000), '005924');
  assert.equal(await verifyTotp(secret, '287082', 59_000), true);
  assert.equal(await verifyTotp(secret, '287083', 59_000), false);

  const env = { AUTH_SECRET: 'test-secret-with-enough-entropy' } as Env;
  const encrypted = await encryptTotpSecret(env, secret);
  assert.notEqual(encrypted.cipher, secret);
  assert.equal(await decryptTotpSecret(env, encrypted.cipher, encrypted.iv), secret);
});

test('verification email uses the WazobiaMail request contract', async () => {
  const originalFetch = globalThis.fetch;
  let capturedUrl = '';
  let capturedInit: RequestInit | undefined;
  globalThis.fetch = async (input, init) => {
    capturedUrl = String(input);
    capturedInit = init;
    return new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    await sendVerificationEmail({ WAZOBIA_API_KEY: 'secret-key' } as Env, 'parent@example.com', '123456');
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.equal(capturedUrl, 'https://app.wazobiamail.com/api/v1/sending/messages');
  const headers = capturedInit?.headers as Record<string, string>;
  assert.equal(headers['X-API-Key'], 'secret-key');
  assert.equal(headers['Content-Type'], 'application/json');
  const payload = JSON.parse(String(capturedInit?.body)) as {
    to: string[];
    content: { from: string; subject: string; textBody: string };
  };
  assert.deepEqual(payload.to, ['parent@example.com']);
  assert.equal(payload.content.from, 'no-reply@qqbaby.dpdns.org');
  assert.match(payload.content.subject, /验证码/);
  assert.match(payload.content.textBody, /123456/);
});
