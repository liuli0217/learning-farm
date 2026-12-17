import type { Env, ProfileRow, UserRow } from './types.ts';

const enc = new TextEncoder();
const PARENT_COOKIE = 'farm_parent';
const STUDENT_COOKIE = 'farm_student';
const PARENT_SESSION_MS = 7 * 24 * 60 * 60 * 1000;
const STUDENT_SESSION_MS = 7 * 24 * 60 * 60 * 1000;
const FAMILY_CODE_TTL_MS = 15 * 60 * 1000;
const PBKDF2_ITERATIONS = 100_000;

export interface AuthResult<T> {
  ok: boolean;
  status: number;
  value?: T;
  error?: string;
}

function b64url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromB64url(text: string): Uint8Array {
  const padded = text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

function randomToken(bytes = 32): string {
  const data = new Uint8Array(bytes);
  crypto.getRandomValues(data);
  return b64url(data);
}

export function newId(prefix: string): string {
  return `${prefix}_${randomToken(16)}`;
}

export async function sha256(value: string): Promise<string> {
  return b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(value))));
}

async function hmac(secret: string, value: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64url(new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(value))));
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    key,
    256,
  );
  return `pbkdf2$${PBKDF2_ITERATIONS}$${b64url(salt)}$${b64url(new Uint8Array(bits))}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, iterationsRaw, saltRaw, hashRaw] = stored.split('$');
  if (scheme !== 'pbkdf2' || !iterationsRaw || !saltRaw || !hashRaw) return false;
  const iterations = Number(iterationsRaw);
  if (!Number.isFinite(iterations) || iterations < 10_000) return false;
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: fromB64url(saltRaw), iterations, hash: 'SHA-256' },
    key,
    256,
  );
  return constantTimeEqual(b64url(new Uint8Array(bits)), hashRaw);
}

export function parseCookies(request: Request): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    out[part.slice(0, index).trim()] = decodeURIComponent(part.slice(index + 1).trim());
  }
  return out;
}

function cookie(env: Env, name: string, value: string, maxAgeSeconds: number): string {
  const secure = !env.APP_ORIGIN || env.APP_ORIGIN.startsWith('https://');
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure ? '; Secure' : ''}`;
}

export function clearCookie(env: Env, name: 'parent' | 'student'): string {
  return cookie(env, name === 'parent' ? PARENT_COOKIE : STUDENT_COOKIE, '', 0);
}

export async function createParentSession(env: Env, userId: string, request: Request): Promise<string> {
  const token = randomToken();
  const now = Date.now();
  await env.DB.prepare(
    'INSERT INTO session (id, token_hash, user_id, expires_at, created_at, updated_at, ip_address, user_agent) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  )
    .bind(
      newId('ses'),
      await sha256(token),
      userId,
      now + PARENT_SESSION_MS,
      now,
      now,
      request.headers.get('cf-connecting-ip') ?? '',
      (request.headers.get('user-agent') ?? '').slice(0, 300),
    )
    .run();
  return cookie(env, PARENT_COOKIE, token, PARENT_SESSION_MS / 1000);
}

export async function parentFromRequest(env: Env, request: Request): Promise<UserRow | null> {
  const token = parseCookies(request)[PARENT_COOKIE];
  if (!token) return null;
  return env.DB.prepare(
    'SELECT u.id, u.email, u.role, u.consent_version, u.consent_timestamp FROM session s JOIN "user" u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?',
  )
    .bind(await sha256(token), Date.now())
    .first<UserRow>();
}

export async function createStudentSession(env: Env, profileId: string): Promise<string> {
  const token = randomToken();
  const now = Date.now();
  await env.DB.prepare(
    'INSERT INTO student_sessions (id, token_hash, profile_id, expires_at, created_at) VALUES (?, ?, ?, ?, ?)',
  )
    .bind(newId('ssn'), await sha256(token), profileId, now + STUDENT_SESSION_MS, now)
    .run();
  return cookie(env, STUDENT_COOKIE, token, STUDENT_SESSION_MS / 1000);
}

export async function studentFromRequest(env: Env, request: Request): Promise<ProfileRow | null> {
  const token = parseCookies(request)[STUDENT_COOKIE];
  if (!token) return null;
  return env.DB.prepare(
    'SELECT p.* FROM student_sessions s JOIN student_profiles p ON p.id = s.profile_id WHERE s.token_hash = ? AND s.expires_at > ? AND s.revoked_at IS NULL',
  )
    .bind(await sha256(token), Date.now())
    .first<ProfileRow>();
}

export async function revokeParentSession(env: Env, request: Request): Promise<void> {
  const token = parseCookies(request)[PARENT_COOKIE];
  if (!token) return;
  await env.DB.prepare('DELETE FROM session WHERE token_hash = ?').bind(await sha256(token)).run();
}

export async function revokeStudentSession(env: Env, request: Request): Promise<void> {
  const token = parseCookies(request)[STUDENT_COOKIE];
  if (!token) return;
  await env.DB.prepare('UPDATE student_sessions SET revoked_at = ? WHERE token_hash = ?').bind(Date.now(), await sha256(token)).run();
}

export async function registerParent(
  env: Env,
  request: Request,
  email: string,
  password: string,
  consentVersion: string,
): Promise<AuthResult<{ user: UserRow; cookie: string }>> {
  const normalized = email.trim().toLowerCase();
  if (!/^\S+@\S+\.\S+$/.test(normalized)) return { ok: false, status: 400, error: '请输入有效邮箱。' };
  if (password.length < 8) return { ok: false, status: 400, error: '密码至少需要 8 个字符。' };
  if (!consentVersion.trim()) return { ok: false, status: 400, error: '请先同意家长条款。' };
  const exists = await env.DB.prepare('SELECT id FROM "user" WHERE email = ?').bind(normalized).first<{ id: string }>();
  if (exists) return { ok: false, status: 409, error: '这个邮箱已经注册。' };
  const now = Date.now();
  const userId = newId('usr');
  const accountId = newId('acc');
  const consentTimestamp = now;
  await env.DB.batch([
    env.DB.prepare(
      'INSERT INTO "user" (id, email, email_verified, role, consent_version, consent_timestamp, created_at, updated_at) VALUES (?, ?, 0, ?, ?, ?, ?, ?)',
    ).bind(userId, normalized, 'parent', consentVersion.trim(), consentTimestamp, now, now),
    env.DB.prepare(
      'INSERT INTO account (id, user_id, account_id, provider_id, password, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).bind(accountId, userId, normalized, 'credential', await hashPassword(password), now, now),
  ]);
  return {
    ok: true,
    status: 201,
    value: {
      user: {
        id: userId,
        email: normalized,
        role: 'parent',
        consent_version: consentVersion.trim(),
        consent_timestamp: consentTimestamp,
      },
      cookie: await createParentSession(env, userId, request),
    },
  };
}

export async function loginParent(
  env: Env,
  request: Request,
  email: string,
  password: string,
): Promise<AuthResult<{ user: UserRow; cookie: string }>> {
  const row = await env.DB.prepare(
    'SELECT u.id, u.email, u.role, u.consent_version, u.consent_timestamp, a.password FROM "user" u JOIN account a ON a.user_id = u.id WHERE u.email = ? AND a.provider_id = ?',
  )
    .bind(email.trim().toLowerCase(), 'credential')
    .first<UserRow & { password: string }>();
  if (!row || !row.password || !(await verifyPassword(password, row.password))) {
    return { ok: false, status: 404, error: '邮箱或密码不正确。' };
  }
  return { ok: true, status: 200, value: { user: row, cookie: await createParentSession(env, row.id, request) } };
}

export async function newFamilyCode(env: Env): Promise<{ code: string; expiresAt: number; hash: string }> {
  if (!env.AUTH_SECRET) throw new Error('AUTH_SECRET is not configured');
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  const code = [...bytes].map((byte) => alphabet[byte % alphabet.length]).join('');
  const expiresAt = Date.now() + FAMILY_CODE_TTL_MS;
  return { code, expiresAt, hash: await hmac(env.AUTH_SECRET, code) };
}

export async function familyCodeHash(env: Env, code: string): Promise<string> {
  return hmac(env.AUTH_SECRET, code.trim().toUpperCase());
}

export async function createSelectionToken(env: Env, ownerUserId: string): Promise<string> {
  const expiresAt = Date.now() + 5 * 60 * 1000;
  const payload = `${ownerUserId}.${expiresAt}`;
  return `${payload}.${await hmac(env.AUTH_SECRET, payload)}`;
}

export async function verifySelectionToken(env: Env, token: string): Promise<string | null> {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [ownerUserId, expiresRaw, signature] = parts;
  const expiresAt = Number(expiresRaw);
  if (!Number.isFinite(expiresAt) || expiresAt < Date.now()) return null;
  const expected = await hmac(env.AUTH_SECRET, `${ownerUserId}.${expiresAt}`);
  return constantTimeEqual(expected, signature) ? ownerUserId : null;
}
