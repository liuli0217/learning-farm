import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import worker from '../src/index.ts';
import { MemoryD1 } from './memoryD1.ts';
import type { EmailMessage, Env } from '../src/types.ts';
import { KNOWLEDGE_CARDS } from '../../src/data/knowledgeCards.ts';
import { createParentSession, hashPassword } from '../src/auth.ts';
import { totpCodeForSecret } from '../src/totp.ts';

const ORIGIN = 'http://localhost:5173';

function env(mailbox: EmailMessage[] = stateMailbox): Env {
  const db = new MemoryD1();
  db.db.exec(readFileSync('migrations/0001_init.sql', 'utf8'));
  db.db.exec(readFileSync('migrations/0002_hardening.sql', 'utf8'));
  db.db.exec(readFileSync('migrations/0003_email_verification_totp.sql', 'utf8'));
  return {
    DB: db,
    AUTH_SECRET: 'integration-test-secret-value',
    APP_ORIGIN: ORIGIN,
    WAZOBIA_API_KEY: 'test-api-key',
    mailSender: async (message) => {
      mailbox.push(message);
    },
  } as Env;
}

function body(data: unknown): RequestInit {
  return {
    method: 'POST',
    headers: { origin: ORIGIN, 'content-type': 'application/json' },
    body: JSON.stringify(data),
  };
}

function cookie(response: Response, name: string): string {
  const header = response.headers.get('set-cookie') ?? '';
  const match = new RegExp(`${name}=([^;]+)`).exec(header);
  assert.ok(match, `missing ${name} cookie in ${header}`);
  return `${name}=${match[1]}`;
}

async function json<T>(response: Response): Promise<T> {
  return (await response.json()) as T;
}

const stateMailbox: EmailMessage[] = [];

function latestEmailCode(mailbox: EmailMessage[] = stateMailbox): string {
  const message = mailbox.at(-1);
  assert.ok(message, 'expected a verification email');
  const match = /(\d{6})/.exec(message.textBody);
  assert.ok(match, `verification code missing from ${message.textBody}`);
  return match[1];
}

async function requestRegistrationCode(email: string, targetEnv: Env = stateEnv): Promise<string> {
  const response = await worker.fetch(
    new Request('http://worker/api/auth/register/code', body({ email })),
    targetEnv,
  );
  assert.equal(response.status, 200);
  return latestEmailCode();
}

async function register(name: string): Promise<{ cookie: string; email: string }> {
  const email = `${name}-${Date.now()}-${Math.random()}@example.com`;
  const verificationCode = await requestRegistrationCode(email);
  const response = await worker.fetch(
    new Request(
      'http://worker/api/auth/register',
      body({ email, password: 'password-1234', consentVersion: 'parent-terms-test', code: verificationCode }),
    ),
    stateEnv,
  );
  assert.equal(response.status, 201);
  return { cookie: cookie(response, 'farm_parent'), email };
}

async function insertLegacyParent(email: string): Promise<string> {
  const userId = `usr_${Math.random().toString(36).slice(2)}`;
  const now = Date.now();
  await stateEnv.DB.batch([
    stateEnv.DB.prepare(
      'INSERT INTO "user" (id, email, email_verified, role, consent_version, consent_timestamp, created_at, updated_at) VALUES (?, ?, 0, ?, ?, ?, ?, ?)',
    ).bind(userId, email, 'parent', 'parent-terms-test', now, now, now),
    stateEnv.DB.prepare(
      'INSERT INTO account (id, user_id, account_id, provider_id, password, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).bind(`acc_${userId}`, userId, email, 'credential', await hashPassword('password-1234'), now, now),
  ]);
  return userId;
}

const stateEnv = env();

test('health check verifies the D1 schema', async () => {
  const healthy = await worker.fetch(new Request('http://worker/api/health', { headers: { origin: ORIGIN } }), stateEnv);
  assert.equal(healthy.status, 200);
  const body = await json<{ ok: boolean; d1: boolean; schemaTables: number }>(healthy);
  assert.equal(body.ok, true);
  assert.equal(body.d1, true);
  assert.equal(body.schemaTables, 10);
});

test('parent auth, profile ownership, family code, student action, and heartbeat', async () => {
  const parentA = await register('parent-a');
  const created = await worker.fetch(
    new Request('http://worker/api/parent/profiles', {
      ...body({ displayName: '小禾', avatar: 'fox', grade: 4 }),
      headers: { origin: ORIGIN, 'content-type': 'application/json', cookie: parentA.cookie },
    }),
    stateEnv,
  );
  assert.equal(created.status, 201);
  const createdData = await json<{ profile: { id: string } }>(created);
  const profileId = createdData.profile.id;

  const noParent = await worker.fetch(
    new Request(`http://worker/api/parent/profiles/${profileId}/dashboard`, { headers: { origin: ORIGIN } }),
    stateEnv,
  );
  assert.equal(noParent.status, 404, 'protected parent routes hide missing/unauthorized resources');

  const codeResponse = await worker.fetch(
    new Request('http://worker/api/family-code', {
      method: 'POST',
      headers: { origin: ORIGIN, cookie: parentA.cookie },
    }),
    stateEnv,
  );
  assert.equal(codeResponse.status, 200);
  const family = await json<{ code: string }>(codeResponse);

  const redeemResponse = await worker.fetch(
    new Request('http://worker/api/family-code/redeem', body({ code: family.code })),
    stateEnv,
  );
  assert.equal(redeemResponse.status, 200);
  const redeem = await json<{ profiles: Array<{ id: string }>; selectionToken: string }>(redeemResponse);
  assert.equal(redeem.profiles[0].id, profileId);

  const reused = await worker.fetch(
    new Request('http://worker/api/family-code/redeem', body({ code: family.code })),
    stateEnv,
  );
  assert.equal(reused.status, 404, 'a family code is single-use');

  const selected = await worker.fetch(
    new Request('http://worker/api/family-code/select', body({ selectionToken: redeem.selectionToken, profileId })),
    stateEnv,
  );
  assert.equal(selected.status, 200);
  const studentCookie = cookie(selected, 'farm_student');

  const unauthorizedState = await worker.fetch(
    new Request('http://worker/api/student/state', { headers: { origin: ORIGIN } }),
    stateEnv,
  );
  assert.equal(unauthorizedState.status, 404);

  const cultivateAction = {
    id: 'act-cultivate-1',
    expectedRevision: 0,
    type: 'cultivate',
    payload: { subject: 'math' },
  };
  const cultivated = await worker.fetch(
    new Request('http://worker/api/student/actions', {
      ...body(cultivateAction),
      headers: { origin: ORIGIN, 'content-type': 'application/json', cookie: studentCookie },
    }),
    stateEnv,
  );
  assert.equal(cultivated.status, 200);
  const afterCultivate = await json<{ revision: number; state: { farms: Record<string, unknown> } }>(cultivated);
  assert.equal(afterCultivate.revision, 1);
  assert.ok(afterCultivate.state.farms.math);

  const mathCard = KNOWLEDGE_CARDS.find((card) => card.subject === 'math')!;
  const plantAction = {
    actionId: 'act-plant-1',
    expectedRevision: afterCultivate.revision,
    type: 'plant',
    payload: { plotIndex: 0, knowledgeId: mathCard.id },
  };
  const planted = await worker.fetch(
    new Request('http://worker/api/student/actions', {
      ...body(plantAction),
      headers: { origin: ORIGIN, 'content-type': 'application/json', cookie: studentCookie },
    }),
    stateEnv,
  );
  assert.equal(planted.status, 200);
  const afterPlant = await json<{ revision: number }>(planted);
  assert.equal(afterPlant.revision, 2);

  const replay = await worker.fetch(
    new Request('http://worker/api/student/actions', {
      ...body(plantAction),
      headers: { origin: ORIGIN, 'content-type': 'application/json', cookie: studentCookie },
    }),
    stateEnv,
  );
  assert.equal(replay.status, 200);
  const replayed = await json<{ revision: number }>(replay);
  assert.equal(replayed.revision, 2, 'replaying an action does not write another revision');
  const receiptCount = await stateEnv.DB.prepare('SELECT COUNT(*) AS count FROM student_actions WHERE profile_id = ?')
    .bind(profileId)
    .first<{ count: number }>();
  assert.equal(receiptCount?.count, 2);

  const reusedId = await worker.fetch(
    new Request('http://worker/api/student/actions', {
      ...body({ ...plantAction, type: 'sleep' }),
      headers: { origin: ORIGIN, 'content-type': 'application/json', cookie: studentCookie },
    }),
    stateEnv,
  );
  assert.equal(reusedId.status, 409, 'an action id cannot be reused for another action');

  const stale = await worker.fetch(
    new Request('http://worker/api/student/actions', {
      ...body({ actionId: 'act-stale', expectedRevision: 0, type: 'sleep', payload: {} }),
      headers: { origin: ORIGIN, 'content-type': 'application/json', cookie: studentCookie },
    }),
    stateEnv,
  );
  assert.equal(stale.status, 409, 'stale revisions are rejected');

  const heartbeat = await worker.fetch(
    new Request('http://worker/api/student/heartbeat', {
      ...body({ seconds: 30 }),
      headers: { origin: ORIGIN, 'content-type': 'application/json', cookie: studentCookie },
    }),
    stateEnv,
  );
  assert.equal(heartbeat.status, 200);
  const usage = await json<{ dailySeconds: number; limitSeconds: number }>(heartbeat);
  assert.equal(usage.dailySeconds, 30);
  assert.equal(usage.limitSeconds, 30 * 60);
  const heartbeatAgain = await worker.fetch(
    new Request('http://worker/api/student/heartbeat', {
      ...body({ seconds: 30 }),
      headers: { origin: ORIGIN, 'content-type': 'application/json', cookie: studentCookie },
    }),
    stateEnv,
  );
  assert.equal((await json<{ dailySeconds: number }>(heartbeatAgain)).dailySeconds, 60);

  const parentB = await register('parent-b');
  const crossParent = await worker.fetch(
    new Request(`http://worker/api/parent/profiles/${profileId}/dashboard`, {
      headers: { origin: ORIGIN, cookie: parentB.cookie },
    }),
    stateEnv,
  );
  assert.equal(crossParent.status, 404, 'parents cannot read another parent profile');

  const second = await worker.fetch(
    new Request('http://worker/api/parent/profiles', {
      ...body({ displayName: '小树', avatar: 'owl', grade: 5 }),
      headers: { origin: ORIGIN, 'content-type': 'application/json', cookie: parentA.cookie },
    }),
    stateEnv,
  );
  const secondProfile = await json<{ profile: { id: string } }>(second);
  const currentState = await worker.fetch(
    new Request('http://worker/api/student/state', { headers: { origin: ORIGIN, cookie: studentCookie } }),
    stateEnv,
  );
  const state = await json<{ state: unknown }>(currentState);
  const imported = await worker.fetch(
    new Request(`http://worker/api/parent/profiles/${secondProfile.profile.id}/import-local`, {
      ...body({ state: state.state }),
      headers: { origin: ORIGIN, 'content-type': 'application/json', cookie: parentA.cookie },
    }),
    stateEnv,
  );
  assert.equal(imported.status, 200, 'an owned profile can import a legacy/local save');

  const lastReceipt = await stateEnv.DB.prepare('SELECT created_at FROM student_actions WHERE profile_id = ? ORDER BY created_at DESC LIMIT 1')
    .bind(profileId)
    .first<{ created_at: number }>();
  assert.equal(typeof lastReceipt?.created_at, 'number');
});

test('family code failures are throttled per client', async () => {
  const parent = await register('parent-throttle');
  const made = await worker.fetch(
    new Request('http://worker/api/family-code', {
      method: 'POST',
      headers: { origin: ORIGIN, cookie: parent.cookie },
    }),
    stateEnv,
  );
  const family = await json<{ code: string }>(made);
  for (let i = 0; i < 5; i++) {
    const failed = await worker.fetch(
      new Request('http://worker/api/family-code/redeem', {
        ...body({ code: `WRONG${i}0` }),
        headers: { origin: ORIGIN, 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.9' },
      }),
      stateEnv,
    );
    assert.equal(failed.status, 404);
  }
  const blocked = await worker.fetch(
    new Request('http://worker/api/family-code/redeem', {
      ...body({ code: family.code }),
      headers: { origin: ORIGIN, 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.9' },
    }),
    stateEnv,
  );
  assert.equal(blocked.status, 404, 'too many failures block redemption for the client');
});

test('registration verifies the email code before creating the parent account', async () => {
  const email = `register-code-${Date.now()}@example.com`;
  stateMailbox.length = 0;
  const started = await worker.fetch(new Request('http://worker/api/auth/register/code', body({ email })), stateEnv);
  assert.equal(started.status, 200);
  const startedBody = await json<{ ok: boolean; retryAfterSeconds: number }>(started);
  assert.equal(startedBody.ok, true);
  assert.equal(startedBody.retryAfterSeconds, 60);
  assert.equal(stateMailbox.at(-1)?.from, 'no-reply@qqbaby.dpdns.org');
  assert.equal(stateMailbox.at(-1)?.to, email);
  assert.equal('code' in startedBody, false);

  const code = latestEmailCode();
  const wrong = await worker.fetch(
    new Request(
      'http://worker/api/auth/register',
      body({ email, password: 'password-1234', consentVersion: 'parent-terms-test', code: code === '000000' ? '111111' : '000000' }),
    ),
    stateEnv,
  );
  assert.equal(wrong.status, 400);

  const created = await worker.fetch(
    new Request(
      'http://worker/api/auth/register',
      body({ email, password: 'password-1234', consentVersion: 'parent-terms-test', code }),
    ),
    stateEnv,
  );
  assert.equal(created.status, 201);
  assert.ok(cookie(created, 'farm_parent'));
  const createdUser = await json<{ user: { consentVersion: string; consentTimestamp: number } }>(created);
  assert.equal(createdUser.user.consentVersion, 'parent-terms-test');
  assert.equal(typeof createdUser.user.consentTimestamp, 'number');
  const user = await stateEnv.DB.prepare(
    'SELECT email_verified, verified_at, verification_method FROM "user" WHERE email = ?',
  ).bind(email).first<{ email_verified: number; verified_at: number; verification_method: string }>();
  assert.equal(user?.email_verified, 1);
  assert.equal(typeof user?.verified_at, 'number');
  assert.equal(user?.verification_method, 'email');
});

test('legacy parents keep an active session but must verify on a fresh login', async () => {
  const email = `legacy-session-${Date.now()}@example.com`;
  const userId = await insertLegacyParent(email);
  const setCookie = await createParentSession(stateEnv, userId, new Request('http://worker/api/auth/session'));
  const sessionCookie = setCookie.split(';')[0];
  const session = await worker.fetch(
    new Request('http://worker/api/auth/session', { headers: { origin: ORIGIN, cookie: sessionCookie } }),
    stateEnv,
  );
  const sessionBody = await json<{ user: { email: string } | null }>(session);
  assert.equal(sessionBody.user?.email, email);

  const login = await worker.fetch(
    new Request('http://worker/api/auth/login', body({ email, password: 'password-1234' })),
    stateEnv,
  );
  assert.equal(login.status, 200);
  assert.equal(login.headers.get('set-cookie'), null);
  const loginBody = await json<{ verificationRequired: boolean }>(login);
  assert.equal(loginBody.verificationRequired, true);

  stateMailbox.length = 0;
  const sent = await worker.fetch(
    new Request('http://worker/api/auth/login/code', body({ email, password: 'password-1234' })),
    stateEnv,
  );
  assert.equal(sent.status, 200);
  const verified = await worker.fetch(
    new Request(
      'http://worker/api/auth/login/verify',
      body({ email, password: 'password-1234', code: latestEmailCode() }),
    ),
    stateEnv,
  );
  assert.equal(verified.status, 200);
  assert.ok(cookie(verified, 'farm_parent'));
});

test('an authenticator can verify registration and is not required on later password logins', async () => {
  const email = `totp-register-${Date.now()}@example.com`;
  const started = await worker.fetch(
    new Request(
      'http://worker/api/auth/register/totp/start',
      body({ email, password: 'password-1234', consentVersion: 'parent-terms-test' }),
    ),
    stateEnv,
  );
  assert.equal(started.status, 200);
  const setup = await json<{
    challengeId: string;
    secret: string;
    otpauthUri: string;
    recoveryCodes: string[];
  }>(started);
  assert.equal(setup.recoveryCodes.length, 8);
  assert.ok(setup.otpauthUri.startsWith('otpauth://totp/'));

  const verified = await worker.fetch(
    new Request(
      'http://worker/api/auth/register/totp/verify',
      body({
        email,
        password: 'password-1234',
        consentVersion: 'parent-terms-test',
        challengeId: setup.challengeId,
        code: await totpCodeForSecret(setup.secret),
      }),
    ),
    stateEnv,
  );
  assert.equal(verified.status, 201);
  assert.ok(cookie(verified, 'farm_parent'));
  const user = await stateEnv.DB.prepare(
    'SELECT id, email_verified, verified_at, verification_method FROM "user" WHERE email = ?',
  ).bind(email).first<{ id: string; email_verified: number; verified_at: number; verification_method: string }>();
  assert.equal(user?.email_verified, 0);
  assert.equal(typeof user?.verified_at, 'number');
  assert.equal(user?.verification_method, 'totp');

  const passwordLogin = await worker.fetch(
    new Request('http://worker/api/auth/login', body({ email, password: 'password-1234' })),
    stateEnv,
  );
  assert.equal(passwordLogin.status, 200);
  const loginBody = await json<{ user?: { email: string } }>(passwordLogin);
  assert.equal(loginBody.user?.email, email);
});

test('a legacy parent can verify with an authenticator recovery code', async () => {
  const email = `totp-recovery-${Date.now()}@example.com`;
  await insertLegacyParent(email);
  const login = await worker.fetch(
    new Request('http://worker/api/auth/login', body({ email, password: 'password-1234' })),
    stateEnv,
  );
  assert.equal((await json<{ verificationRequired: boolean }>(login)).verificationRequired, true);

  const started = await worker.fetch(
    new Request('http://worker/api/auth/login/totp/start', body({ email, password: 'password-1234' })),
    stateEnv,
  );
  assert.equal(started.status, 200);
  const setup = await json<{ challengeId: string; recoveryCodes: string[] }>(started);
  const verified = await worker.fetch(
    new Request(
      'http://worker/api/auth/login/totp/verify',
      body({ email, password: 'password-1234', challengeId: setup.challengeId, code: setup.recoveryCodes[0] }),
    ),
    stateEnv,
  );
  assert.equal(verified.status, 200);
  assert.ok(cookie(verified, 'farm_parent'));
  const used = await stateEnv.DB.prepare('SELECT COUNT(*) AS count FROM user_recovery_codes WHERE used_at IS NOT NULL')
    .first<{ count: number }>();
  assert.equal(used?.count, 1);
  const laterLogin = await worker.fetch(
    new Request('http://worker/api/auth/login', body({ email, password: 'password-1234' })),
    stateEnv,
  );
  assert.equal(laterLogin.status, 200);
  assert.equal((await json<{ user?: { email: string } }>(laterLogin)).user?.email, email);
});

test('verification codes expire, are rate limited, and stop after too many failures', async () => {
  const email = `code-limits-${Date.now()}@example.com`;
  const started = await worker.fetch(new Request('http://worker/api/auth/register/code', body({ email })), stateEnv);
  assert.equal(started.status, 200);
  const immediateRetry = await worker.fetch(new Request('http://worker/api/auth/register/code', body({ email })), stateEnv);
  assert.equal(immediateRetry.status, 429);
  const code = latestEmailCode();
  await stateEnv.DB.prepare('UPDATE email_verification_codes SET expires_at = 0 WHERE email = ?').bind(email).run();
  const expired = await worker.fetch(
    new Request(
      'http://worker/api/auth/register',
      body({ email, password: 'password-1234', consentVersion: 'parent-terms-test', code }),
    ),
    stateEnv,
  );
  assert.equal(expired.status, 400);

  const secondEmail = `code-attempts-${Date.now()}@example.com`;
  await worker.fetch(new Request('http://worker/api/auth/register/code', body({ email: secondEmail })), stateEnv);
  const secondCode = latestEmailCode();
  const wrongCode = secondCode === '000000' ? '111111' : '000000';
  for (let attempt = 0; attempt < 5; attempt++) {
    const failed = await worker.fetch(
      new Request(
        'http://worker/api/auth/register',
        body({ email: secondEmail, password: 'password-1234', consentVersion: 'parent-terms-test', code: wrongCode }),
      ),
      stateEnv,
    );
    assert.equal(failed.status, 400);
  }
  const exhausted = await worker.fetch(
    new Request(
      'http://worker/api/auth/register',
      body({ email: secondEmail, password: 'password-1234', consentVersion: 'parent-terms-test', code: secondCode }),
    ),
    stateEnv,
  );
  assert.equal(exhausted.status, 400);
});

test('email verification fails closed when the provider is unavailable or unconfigured', async () => {
  const failing = env([]);
  failing.mailSender = async () => {
    throw new Error('provider down');
  };
  const failedEmail = `mail-fail-${Date.now()}@example.com`;
  const failedSend = await worker.fetch(
    new Request('http://worker/api/auth/register/code', body({ email: failedEmail })),
    failing,
  );
  assert.equal(failedSend.status, 503);
  const failedCodeCount = await failing.DB.prepare('SELECT COUNT(*) AS count FROM email_verification_codes WHERE email = ?')
    .bind(failedEmail)
    .first<{ count: number }>();
  assert.equal(failedCodeCount?.count, 0);

  const unconfigured = env([]);
  delete unconfigured.mailSender;
  delete unconfigured.WAZOBIA_API_KEY;
  const missingEmail = `mail-missing-${Date.now()}@example.com`;
  const missingKey = await worker.fetch(
    new Request('http://worker/api/auth/register/code', body({ email: missingEmail })),
    unconfigured,
  );
  assert.equal(missingKey.status, 503);
  const missingCodeCount = await unconfigured.DB.prepare('SELECT COUNT(*) AS count FROM email_verification_codes WHERE email = ?')
    .bind(missingEmail)
    .first<{ count: number }>();
  assert.equal(missingCodeCount?.count, 0);
});
