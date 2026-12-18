import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import worker from '../src/index.ts';
import { MemoryD1 } from './memoryD1.ts';
import type { Env } from '../src/types.ts';
import { KNOWLEDGE_CARDS } from '../../src/data/knowledgeCards.ts';

const ORIGIN = 'http://localhost:5173';

function env(): Env {
  const db = new MemoryD1();
  db.db.exec(readFileSync('migrations/0001_init.sql', 'utf8'));
  db.db.exec(readFileSync('migrations/0002_hardening.sql', 'utf8'));
  return { DB: db, AUTH_SECRET: 'integration-test-secret-value', APP_ORIGIN: ORIGIN } as Env;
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

async function register(name: string): Promise<{ cookie: string; email: string }> {
  const email = `${name}-${Date.now()}-${Math.random()}@example.com`;
  const response = await worker.fetch(
    new Request('http://worker/api/auth/register', body({ email, password: 'password-1234', consentVersion: 'parent-terms-test' })),
    stateEnv,
  );
  assert.equal(response.status, 201);
  return { cookie: cookie(response, 'farm_parent'), email };
}

const stateEnv = env();

test('health check verifies the D1 schema', async () => {
  const healthy = await worker.fetch(new Request('http://worker/api/health', { headers: { origin: ORIGIN } }), stateEnv);
  assert.equal(healthy.status, 200);
  const body = await json<{ ok: boolean; d1: boolean; schemaTables: number }>(healthy);
  assert.equal(body.ok, true);
  assert.equal(body.d1, true);
  assert.equal(body.schemaTables, 6);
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
    actionId: 'act-cultivate-1',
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
