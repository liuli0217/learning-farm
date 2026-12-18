import type { Env, ProfileRow } from './types.ts';
import {
  clearCookie,
  createSelectionToken,
  createStudentSession,
  familyCodeHash,
  loginParent,
  newFamilyCode,
  newId,
  parentFromRequest,
  parseCookies,
  publicUser,
  revokeParentSession,
  revokeStudentSession,
  studentFromRequest,
  verifySelectionToken,
} from './auth.ts';
import {
  loginWithEmailCode,
  registerWithEmailCode,
  startLoginEmailCode,
  startLoginTotp,
  startRegistrationEmailCode,
  startRegistrationTotp,
  verifyLoginTotp,
  verifyRegistrationTotp,
} from './verification.ts';
import {
  addActiveSeconds,
  approveComprehensive,
  dashboardForProfile,
  loadProfileState,
  localDateFor,
  publicProfile,
  saveProfileState,
} from './state.ts';
import { performStudentAction } from './actions.ts';
import { FarmStore } from '../../src/systems/FarmStore.ts';
import { RULES } from '../../src/systems/rules.ts';

const FAMILY_CODE_FAILURE_WINDOW = 15 * 60 * 1000;
const FAMILY_CODE_MAX_FAILURES = 5;

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };

function cors(env: Env, request: Request): Record<string, string> {
  const origin = request.headers.get('origin');
  if (!origin || !env.APP_ORIGIN) return {};
  if (origin !== env.APP_ORIGIN) return {};
  return {
    'access-control-allow-origin': origin,
    'access-control-allow-credentials': 'true',
    'access-control-allow-methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
    'access-control-allow-headers': 'content-type',
    vary: 'origin',
  };
}

function json(env: Env, request: Request, body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...JSON_HEADERS, ...cors(env, request), ...headers } });
}

function notFound(env: Env, request: Request): Response {
  return json(env, request, { error: 'not found' }, 404);
}

async function body<T>(request: Request): Promise<T | null> {
  try {
    const contentLength = Number(request.headers.get('content-length') ?? '0');
    if (contentLength > 1_000_000) return null;
    return (await request.json()) as T;
  } catch {
    return null;
  }
}

function originAllowed(env: Env, request: Request): boolean {
  const origin = request.headers.get('origin');
  return !origin || !env.APP_ORIGIN || origin === env.APP_ORIGIN;
}

async function ownedProfile(env: Env, userId: string, profileId: string): Promise<ProfileRow | null> {
  return env.DB.prepare('SELECT * FROM student_profiles WHERE id = ? AND owner_user_id = ?').bind(profileId, userId).first<ProfileRow>();
}

function grade(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(1, Math.min(12, Math.floor(n))) : 4;
}

function avatar(value: unknown): string {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, 32) : 'sprout';
}

function displayName(value: unknown): string {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, 24) : '小农夫';
}

function clientKey(request: Request): string {
  return request.headers.get('cf-connecting-ip') ?? request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'local';
}

async function familyCodeBlocked(env: Env, request: Request): Promise<boolean> {
  const row = await env.DB.prepare('SELECT COUNT(*) AS count FROM family_code_attempts WHERE client_key = ? AND attempted_at >= ?')
    .bind(clientKey(request), Date.now() - FAMILY_CODE_FAILURE_WINDOW)
    .first<{ count: number }>();
  return Number(row?.count ?? 0) >= FAMILY_CODE_MAX_FAILURES;
}

async function rememberFamilyCodeFailure(env: Env, request: Request): Promise<void> {
  await env.DB.prepare('INSERT INTO family_code_attempts (id, client_key, attempted_at) VALUES (?, ?, ?)')
    .bind(newId('fca'), clientKey(request), Date.now())
    .run();
}

async function withStudentState(
  env: Env,
  profile: ProfileRow,
  mutate: (store: FarmStore) => { ok: boolean; message: string },
): Promise<ResponseLike> {
  const loaded = await loadProfileState(env, profile);
  const store = new FarmStore(loaded.data);
  const result = mutate(store);
  const saved = await saveProfileState(env, profile, store.data, profile.revision);
  return { result, saved };
}

interface ResponseLike {
  result: { ok: boolean; message: string };
  saved: Awaited<ReturnType<typeof saveProfileState>>;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(env, request) });
    if (request.method !== 'GET' && !originAllowed(env, request)) return json(env, request, { error: 'forbidden' }, 403);
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    if (path === '/api/health') {
      const required = [
        'student_profiles',
        'student_sessions',
        'subject_farms',
        'plants',
        'card_states',
        'family_codes',
        'email_verification_codes',
        'totp_challenges',
        'user_authenticators',
        'user_recovery_codes',
      ];
      try {
        const found = await env.DB.prepare(
          `SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table' AND name IN (${required.map(() => '?').join(',')})`,
        ).bind(...required).first<{ count: number }>();
        const count = Number(found?.count ?? 0);
        return json(env, request, { ok: count === required.length, time: Date.now(), d1: true, schemaTables: count }, count === required.length ? 200 : 503);
      } catch (error) {
        console.error('D1 health check failed', error);
        return json(env, request, {
          ok: false,
          time: Date.now(),
          d1: false,
          error: 'D1 unavailable',
        }, 503);
      }
    }

    // --- parent auth -----------------------------------------------------------
    if (path === '/api/auth/register/code' && request.method === 'POST') {
      const input = await body<{ email?: string }>(request);
      if (!input?.email) return json(env, request, { error: '缺少邮箱。' }, 400);
      const started = await startRegistrationEmailCode(env, request, input.email);
      if (!started.ok || !started.value) return json(env, request, { error: started.error }, started.status);
      return json(env, request, started.value);
    }
    if (path === '/api/auth/register/totp/start' && request.method === 'POST') {
      const input = await body<{ email?: string; password?: string; consentVersion?: string }>(request);
      if (!input?.email || !input.password || !input.consentVersion) return json(env, request, { error: '缺少注册信息。' }, 400);
      const started = await startRegistrationTotp(env, request, input.email, input.password, input.consentVersion);
      if (!started.ok || !started.value) return json(env, request, { error: started.error }, started.status);
      return json(env, request, started.value);
    }
    if (path === '/api/auth/register/totp/verify' && request.method === 'POST') {
      const input = await body<{
        email?: string;
        password?: string;
        consentVersion?: string;
        challengeId?: string;
        code?: string;
      }>(request);
      if (!input?.email || !input.password || !input.consentVersion || !input.challengeId || !input.code) {
        return json(env, request, { error: '缺少验证信息。' }, 400);
      }
      const created = await verifyRegistrationTotp(
        env,
        request,
        input.email,
        input.password,
        input.consentVersion,
        input.challengeId,
        input.code,
      );
      if (!created.ok || !created.value) return json(env, request, { error: created.error }, created.status);
      return json(env, request, { user: created.value.user }, 201, { 'set-cookie': created.value.cookie });
    }
    if (path === '/api/auth/register' && request.method === 'POST') {
      const input = await body<{ email?: string; password?: string; consentVersion?: string; code?: string }>(request);
      if (!input?.email || !input.password || !input.consentVersion || !input.code) {
        return json(env, request, { error: '缺少注册信息或验证码。' }, 400);
      }
      const created = await registerWithEmailCode(env, request, input.email, input.password, input.consentVersion, input.code);
      if (!created.ok || !created.value) return json(env, request, { error: created.error }, created.status);
      return json(env, request, { user: created.value.user }, 201, { 'set-cookie': created.value.cookie });
    }
    if (path === '/api/auth/login/code' && request.method === 'POST') {
      const input = await body<{ email?: string; password?: string }>(request);
      if (!input?.email || !input.password) return json(env, request, { error: '缺少登录信息。' }, 400);
      const started = await startLoginEmailCode(env, request, input.email, input.password);
      if (!started.ok || !started.value) return json(env, request, { error: started.error }, started.status);
      return json(env, request, started.value);
    }
    if (path === '/api/auth/login/verify' && request.method === 'POST') {
      const input = await body<{ email?: string; password?: string; code?: string }>(request);
      if (!input?.email || !input.password || !input.code) return json(env, request, { error: '缺少验证信息。' }, 400);
      const verified = await loginWithEmailCode(env, request, input.email, input.password, input.code);
      if (!verified.ok || !verified.value) return json(env, request, { error: verified.error }, verified.status);
      return json(env, request, { user: verified.value.user }, 200, { 'set-cookie': verified.value.cookie });
    }
    if (path === '/api/auth/login/totp/start' && request.method === 'POST') {
      const input = await body<{ email?: string; password?: string }>(request);
      if (!input?.email || !input.password) return json(env, request, { error: '缺少登录信息。' }, 400);
      const started = await startLoginTotp(env, request, input.email, input.password);
      if (!started.ok || !started.value) return json(env, request, { error: started.error }, started.status);
      return json(env, request, started.value);
    }
    if (path === '/api/auth/login/totp/verify' && request.method === 'POST') {
      const input = await body<{ email?: string; password?: string; challengeId?: string; code?: string }>(request);
      if (!input?.email || !input.password || !input.challengeId || !input.code) {
        return json(env, request, { error: '缺少验证信息。' }, 400);
      }
      const verified = await verifyLoginTotp(env, request, input.email, input.password, input.challengeId, input.code);
      if (!verified.ok || !verified.value) return json(env, request, { error: verified.error }, verified.status);
      return json(env, request, { user: verified.value.user }, 200, { 'set-cookie': verified.value.cookie });
    }
    if (path === '/api/auth/login' && request.method === 'POST') {
      const input = await body<{ email?: string; password?: string }>(request);
      if (!input?.email || !input.password) return notFound(env, request);
      const logged = await loginParent(env, request, input.email, input.password);
      if (!logged.ok || !logged.value) return json(env, request, { error: logged.error }, logged.status);
      if ('verificationRequired' in logged.value) return json(env, request, logged.value);
      return json(env, request, { user: logged.value.user }, 200, { 'set-cookie': logged.value.cookie });
    }
    if (path === '/api/auth/logout' && request.method === 'POST') {
      await revokeParentSession(env, request);
      return json(env, request, { ok: true }, 200, { 'set-cookie': clearCookie(env, 'parent') });
    }
    if (path === '/api/auth/session' && request.method === 'GET') {
      const user = await parentFromRequest(env, request);
      return json(env, request, { user: user ? publicUser(user) : null });
    }

    // --- parent profiles -------------------------------------------------------
    if (path === '/api/parent/profiles' && request.method === 'GET') {
      const user = await parentFromRequest(env, request);
      if (!user) return notFound(env, request);
      const rows = await env.DB.prepare('SELECT * FROM student_profiles WHERE owner_user_id = ? ORDER BY created_at').bind(user.id).all<ProfileRow>();
      const cards = [];
      for (const row of rows.results ?? []) cards.push(await dashboardForProfile(env, row));
      return json(env, request, { profiles: cards });
    }
    if (path === '/api/parent/profiles' && request.method === 'POST') {
      const user = await parentFromRequest(env, request);
      if (!user) return notFound(env, request);
      const input = await body<{ displayName?: string; avatar?: string; grade?: number }>(request);
      if (!input) return json(env, request, { error: '缺少档案信息。' }, 400);
      const now = Date.now();
      const profile: ProfileRow = {
        id: newId('std'),
        owner_user_id: user.id,
        display_name: displayName(input.displayName),
        avatar: avatar(input.avatar),
        grade: grade(input.grade),
        daily_limit_minutes: 30,
        timezone: 'Asia/Shanghai',
        current_subject: 'math',
        settings_json: '{"sfxVolume":0.6,"bgmVolume":0.3}',
        day_offset: 0,
        first_day: localDateFor('Asia/Shanghai'),
        seen_intro: 0,
        revision: 0,
        created_at: now,
        updated_at: now,
      };
      await env.DB.prepare(
        'INSERT INTO student_profiles (id, owner_user_id, display_name, avatar, grade, daily_limit_minutes, timezone, current_subject, settings_json, day_offset, first_day, seen_intro, revision, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      ).bind(
        profile.id,
        profile.owner_user_id,
        profile.display_name,
        profile.avatar,
        profile.grade,
        profile.daily_limit_minutes,
        profile.timezone,
        profile.current_subject,
        profile.settings_json,
        profile.day_offset,
        profile.first_day,
        profile.seen_intro,
        profile.revision,
        profile.created_at,
        profile.updated_at,
      ).run();
      return json(env, request, { profile: await dashboardForProfile(env, profile) }, 201);
    }

    const profileMatch = /^\/api\/parent\/profiles\/([^/]+)(?:\/(dashboard|approve-comprehensive|settings|import-local))?$/.exec(path);
    if (profileMatch) {
      const user = await parentFromRequest(env, request);
      if (!user) return notFound(env, request);
      const profile = await ownedProfile(env, user.id, profileMatch[1]);
      if (!profile) return notFound(env, request);
      const action = profileMatch[2];
      if (!action && request.method === 'PATCH') {
        const input = await body<{ displayName?: string; avatar?: string; grade?: number; dailyLimitMinutes?: number }>(request);
        if (!input) return json(env, request, { error: '缺少档案信息。' }, 400);
        const limit = Math.max(5, Math.min(240, Math.floor(Number(input.dailyLimitMinutes ?? profile.daily_limit_minutes))));
        await env.DB.prepare(
          'UPDATE student_profiles SET display_name = ?, avatar = ?, grade = ?, daily_limit_minutes = ?, updated_at = ? WHERE id = ? AND owner_user_id = ?',
        ).bind(displayName(input.displayName), avatar(input.avatar), grade(input.grade), limit, Date.now(), profile.id, user.id).run();
        return json(env, request, { ok: true });
      }
      if (action === 'settings' && request.method === 'PUT') {
        const input = await body<{ dailyLimitMinutes?: number }>(request);
        const limit = Math.max(5, Math.min(240, Math.floor(Number(input?.dailyLimitMinutes ?? profile.daily_limit_minutes))));
        await env.DB.prepare('UPDATE student_profiles SET daily_limit_minutes = ?, updated_at = ? WHERE id = ? AND owner_user_id = ?').bind(limit, Date.now(), profile.id, user.id).run();
        return json(env, request, { ok: true, dailyLimitMinutes: limit });
      }
      if (action === 'dashboard' && request.method === 'GET') return json(env, request, { profile: await dashboardForProfile(env, profile) });
      if (action === 'approve-comprehensive' && request.method === 'POST') {
        const approved = await approveComprehensive(env, profile);
        if (!approved.ok) return json(env, request, { error: approved.error }, approved.status);
        return json(env, request, { ok: true, revision: approved.revision });
      }
      if (action === 'import-local' && request.method === 'POST') {
        const input = await body<{ state?: unknown }>(request);
        if (!input?.state) return json(env, request, { error: '缺少旧存档。' }, 400);
        const imported = await saveProfileState(env, profile, input.state, profile.revision);
        if (!imported.ok) return json(env, request, { error: imported.error, revision: imported.revision }, imported.status);
        const refreshed = await ownedProfile(env, user.id, profile.id);
        return json(env, request, {
          ok: true,
          revision: imported.revision,
          profile: refreshed ? await dashboardForProfile(env, refreshed) : null,
        });
      }
      return notFound(env, request);
    }

    // --- family code -----------------------------------------------------------
    if (path === '/api/family-code' && request.method === 'POST') {
      const user = await parentFromRequest(env, request);
      if (!user) return notFound(env, request);
      const code = await newFamilyCode(env);
      await env.DB.prepare('INSERT INTO family_codes (id, owner_user_id, code_hash, expires_at, attempts, created_at) VALUES (?, ?, ?, ?, 0, ?)')
        .bind(newId('fam'), user.id, code.hash, code.expiresAt, Date.now())
        .run();
      return json(env, request, { code: code.code, expiresAt: code.expiresAt });
    }
    if (path === '/api/family-code/redeem' && request.method === 'POST') {
      if (await familyCodeBlocked(env, request)) return notFound(env, request);
      const input = await body<{ code?: string }>(request);
      if (!input?.code) return notFound(env, request);
      const hash = await familyCodeHash(env, input.code);
      const row = await env.DB.prepare('SELECT id, owner_user_id, expires_at, used_at FROM family_codes WHERE code_hash = ? ORDER BY created_at DESC LIMIT 1')
        .bind(hash)
        .first<{ id: string; owner_user_id: string; expires_at: number; used_at: number | null }>();
      if (!row || row.used_at || row.expires_at < Date.now()) {
        await rememberFamilyCodeFailure(env, request);
        return notFound(env, request);
      }
      const used = await env.DB.prepare('UPDATE family_codes SET used_at = ? WHERE id = ? AND used_at IS NULL').bind(Date.now(), row.id).run();
      if (Number(used.meta?.changes ?? 0) !== 1) {
        await rememberFamilyCodeFailure(env, request);
        return notFound(env, request);
      }
      await env.DB.prepare('DELETE FROM family_code_attempts WHERE client_key = ?').bind(clientKey(request)).run();
      const profiles = await env.DB.prepare('SELECT id, display_name, avatar, grade FROM student_profiles WHERE owner_user_id = ? ORDER BY created_at')
        .bind(row.owner_user_id)
        .all<{ id: string; display_name: string; avatar: string; grade: number }>();
      return json(env, request, {
        profiles: (profiles.results ?? []).map((p) => ({ id: p.id, displayName: p.display_name, avatar: p.avatar, grade: p.grade })),
        selectionToken: await createSelectionToken(env, row.owner_user_id),
      });
    }
    if (path === '/api/family-code/select' && request.method === 'POST') {
      const input = await body<{ selectionToken?: string; profileId?: string }>(request);
      if (!input?.selectionToken || !input.profileId) return notFound(env, request);
      const ownerId = await verifySelectionToken(env, input.selectionToken);
      if (!ownerId) return notFound(env, request);
      const profile = await ownedProfile(env, ownerId, input.profileId);
      if (!profile) return notFound(env, request);
      return json(env, request, { profile: publicProfile(profile) }, 200, { 'set-cookie': await createStudentSession(env, profile.id) });
    }

    // --- student session and state --------------------------------------------
    if (path === '/api/student/session' && request.method === 'GET') {
      const profile = await studentFromRequest(env, request);
      return profile ? json(env, request, { profile: publicProfile(profile) }) : json(env, request, { profile: null });
    }
    if (path === '/api/student/logout' && request.method === 'POST') {
      await revokeStudentSession(env, request);
      return json(env, request, { ok: true }, 200, { 'set-cookie': clearCookie(env, 'student') });
    }
    if (path === '/api/student/state' && request.method === 'GET') {
      const profile = await studentFromRequest(env, request);
      if (!profile) return notFound(env, request);
      const loaded = await loadProfileState(env, profile);
      return json(env, request, { profile: publicProfile(profile), state: loaded.data, revision: profile.revision });
    }
    if (path === '/api/student/heartbeat' && request.method === 'POST') {
      const profile = await studentFromRequest(env, request);
      if (!profile) return notFound(env, request);
      const input = await body<{ seconds?: number }>(request);
      const usage = await addActiveSeconds(env, profile, Number(input?.seconds ?? 0));
      return json(env, request, usage);
    }
    if (path === '/api/student/readiness' && request.method === 'GET') {
      const profile = await studentFromRequest(env, request);
      if (!profile) return notFound(env, request);
      const loaded = await loadProfileState(env, profile);
      const store = new FarmStore(loaded.data);
      return json(env, request, { readiness: store.readiness, questions: store.readinessCheck().map((q) => ({ ...q, answer: undefined, accepts: undefined })) });
    }
    if (path === '/api/student/readiness/submit' && request.method === 'POST') {
      const profile = await studentFromRequest(env, request);
      if (!profile) return notFound(env, request);
      const input = await body<{ right?: number; total?: number }>(request);
      const outcome = await withStudentState(env, profile, (store) => {
        const result = store.submitReadinessCheck(Number(input?.right ?? 0), Number(input?.total ?? RULES.readinessQuestions));
        return { ok: result.passed, message: result.message };
      });
      return json(env, request, { ...outcome, state: outcome.saved.data });
    }
    const projectMatch = /^\/api\/student\/projects\/([^/]+)\/submit$/.exec(path);
    if (projectMatch && request.method === 'POST') {
      const profile = await studentFromRequest(env, request);
      if (!profile) return notFound(env, request);
      const input = await body<{ right?: number }>(request);
      const projectId = decodeURIComponent(projectMatch[1]);
      const outcome = await withStudentState(env, profile, (store) => {
        const result = store.submitProject(projectId, Number(input?.right ?? 0));
        return { ok: result.passed, message: result.message };
      });
      return json(env, request, { ...outcome, state: outcome.saved.data });
    }
    if (path === '/api/student/actions' && request.method === 'POST') {
      const profile = await studentFromRequest(env, request);
      if (!profile) return notFound(env, request);
      const input = await body<{
        id?: string;
        actionId?: string;
        expectedRevision?: number;
        type?: string;
        payload?: Record<string, unknown>;
      }>(request);
      const actionId = input?.actionId ?? input?.id;
      if (!actionId || !input?.type) return json(env, request, { error: '缺少动作。' }, 400);
      const outcome = await performStudentAction(env, profile, {
        actionId,
        expectedRevision: input.expectedRevision,
        type: input.type,
        payload: input.payload ?? {},
      });
      return json(env, request, {
        ok: outcome.ok,
        result: outcome.result,
        state: outcome.state,
        revision: outcome.revision,
        error: outcome.error,
      }, outcome.status);
    }

    return notFound(env, request);
  },
};
