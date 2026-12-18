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

export type ParentLogin = { user: UserRow; cookie: string } | { verificationRequired: true; email: string };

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

export async function hmacSha256(secret: string, value: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64url(new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(value))));
}

export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isValidEmail(email: string): boolean {
  return /^\S+@\S+\.\S+$/.test(email);
}

export function publicUser(user: UserRow): UserRow {
  return {
    id: user.id,
    email: user.email,
    email_verified: user.email_verified,
    verified_at: user.verified_at,
    verification_method: user.verification_method,
    role: user.role,
    consent_version: user.consent_version,
    consent_timestamp: user.consent_timestamp,
  };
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
    'SELECT u.id, u.email, u.email_verified, u.verified_at, u.verification_method, u.role, u.consent_version, u.consent_timestamp FROM session s JOIN "user" u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?',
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

export async function credentialUser(
  env: Env,
  email: string,
  password: string,
): Promise<(UserRow & { password: string }) | null> {
  const row = await env.DB.prepare(
    'SELECT u.id, u.email, u.email_verified, u.verified_at, u.verification_method, u.role, u.consent_version, u.consent_timestamp, a.password FROM "user" u JOIN account a ON a.user_id = u.id WHERE u.email = ? AND a.provider_id = ?',
  )
    .bind(normalizeEmail(email), 'credential')
    .first<UserRow & { password: string }>();
  if (!row || !row.password || !(await verifyPassword(password, row.password))) return null;
  return row;
}

export async function loginParent(
  env: Env,
  request: Request,
  email: string,
  password: string,
): Promise<AuthResult<ParentLogin>> {
  const row = await credentialUser(env, email, password);
  if (!row) return { ok: false, status: 404, error: '邮箱或密码不正确。' };
  if (row.verified_at == null) {
    return { ok: true, status: 200, value: { verificationRequired: true, email: row.email } };
  }
  return {
    ok: true,
    status: 200,
    value: { user: publicUser(row), cookie: await createParentSession(env, row.id, request) },
  };
}

export async function newFamilyCode(env: Env): Promise<{ code: string; expiresAt: number; hash: string }> {
  if (!env.AUTH_SECRET) throw new Error('AUTH_SECRET is not configured');
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  const code = [...bytes].map((byte) => alphabet[byte % alphabet.length]).join('');
  const expiresAt = Date.now() + FAMILY_CODE_TTL_MS;
  return { code, expiresAt, hash: await hmacSha256(env.AUTH_SECRET, code) };
}

export async function familyCodeHash(env: Env, code: string): Promise<string> {
  return hmacSha256(env.AUTH_SECRET, code.trim().toUpperCase());
}

export async function createSelectionToken(env: Env, ownerUserId: string): Promise<string> {
  const expiresAt = Date.now() + 5 * 60 * 1000;
  const payload = `${ownerUserId}.${expiresAt}`;
  return `${payload}.${await hmacSha256(env.AUTH_SECRET, payload)}`;
}

export async function verifySelectionToken(env: Env, token: string): Promise<string | null> {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [ownerUserId, expiresRaw, signature] = parts;
  const expiresAt = Number(expiresRaw);
  if (!Number.isFinite(expiresAt) || expiresAt < Date.now()) return null;
  const expected = await hmacSha256(env.AUTH_SECRET, `${ownerUserId}.${expiresAt}`);
  return constantTimeEqual(expected, signature) ? ownerUserId : null;
}
