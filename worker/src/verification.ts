import type { Env, UserRow } from './types.ts';
import type { ParentUser } from '../../shared/contracts.ts';
import {
  type AuthResult,
  constantTimeEqual,
  createParentSession,
  credentialUser,
  hashPassword,
  hmacSha256,
  isValidEmail,
  newId,
  normalizeEmail,
  publicUser,
} from './auth.ts';
import { MailDeliveryError, sendVerificationEmail } from './mail.ts';
import {
  decryptTotpSecret,
  encryptTotpSecret,
  formatTotpSecret,
  hashRecoveryCode,
  newRecoveryCodes,
  newTotpSecret,
  normalizeRecoveryCode,
  otpauthUri,
  verifyTotp,
} from './totp.ts';

const CODE_TTL_MS = 10 * 60 * 1000;
const CODE_COOLDOWN_MS = 60 * 1000;
const MAX_CODE_ATTEMPTS = 5;
const EMAIL_HOURLY_LIMIT = 5;
const CLIENT_HOURLY_LIMIT = 10;

type Purpose = 'register' | 'login';

interface EmailCodeRow {
  id: string;
  email: string;
  purpose: string;
  code_hash: string;
  attempts: number;
  expires_at: number;
}

interface TotpChallengeRow {
  id: string;
  email: string;
  purpose: string;
  secret_cipher: string;
  secret_iv: string;
  recovery_hashes_json: string;
  attempts: number;
  expires_at: number;
}

export interface EmailCodeStart {
  ok: true;
  expiresAt: number;
  retryAfterSeconds: number;
}

export interface TotpSetup {
  challengeId: string;
  secret: string;
  otpauthUri: string;
  recoveryCodes: string[];
  expiresAt: number;
}

interface VerifiedParent {
  user: ParentUser;
  cookie: string;
}

function clientKey(request: Request): string {
  return request.headers.get('cf-connecting-ip') ?? request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'local';
}

function sixDigitCode(): string {
  const max = 0x1_0000_0000;
  const ceiling = max - (max % 1_000_000);
  const data = new Uint32Array(1);
  do crypto.getRandomValues(data); while (data[0] >= ceiling);
  return String(data[0] % 1_000_000).padStart(6, '0');
}

function normalizeCode(code: string): string {
  return code.replace(/\D/g, '').slice(0, 6);
}

async function codeHash(env: Env, email: string, purpose: Purpose, code: string): Promise<string> {
  if (!env.AUTH_SECRET) throw new Error('AUTH_SECRET is not configured');
  return hmacSha256(env.AUTH_SECRET, `email-code:${purpose}:${email}:${normalizeCode(code)}`);
}

function validateRegistration(email: string, password: string, consentVersion: string): string | null {
  if (!isValidEmail(email)) return '请输入有效邮箱。';
  if (password.length < 8) return '密码至少需要 8 个字符。';
  if (!consentVersion.trim()) return '请先同意家长条款。';
  return null;
}

async function userExists(env: Env, email: string): Promise<boolean> {
  return Boolean(await env.DB.prepare('SELECT id FROM "user" WHERE email = ?').bind(email).first<{ id: string }>());
}

async function emailRateLimited(
  env: Env,
  email: string,
  purpose: Purpose,
  request: Request,
): Promise<{ retryAfterSeconds: number; error: string } | null> {
  const now = Date.now();
  const latest = await env.DB.prepare(
    'SELECT created_at FROM email_verification_codes WHERE email = ? AND purpose = ? ORDER BY created_at DESC LIMIT 1',
  )
    .bind(email, purpose)
    .first<{ created_at: number }>();
  if (latest && now - latest.created_at < CODE_COOLDOWN_MS) {
    return {
      retryAfterSeconds: Math.ceil((latest.created_at + CODE_COOLDOWN_MS - now) / 1000),
      error: '验证码刚发送过，请稍后再试。',
    };
  }

  const windowStart = now - 60 * 60 * 1000;
  const byEmail = await env.DB.prepare(
    'SELECT COUNT(*) AS count FROM email_verification_codes WHERE email = ? AND purpose = ? AND created_at >= ?',
  )
    .bind(email, purpose, windowStart)
    .first<{ count: number }>();
  if (Number(byEmail?.count ?? 0) >= EMAIL_HOURLY_LIMIT) {
    return { retryAfterSeconds: 3600, error: '这个邮箱发送验证码过于频繁，请稍后再试。' };
  }

  const byClient = await env.DB.prepare(
    'SELECT COUNT(*) AS count FROM email_verification_codes WHERE client_key = ? AND created_at >= ?',
  )
    .bind(clientKey(request), windowStart)
    .first<{ count: number }>();
  if (Number(byClient?.count ?? 0) >= CLIENT_HOURLY_LIMIT) {
    return { retryAfterSeconds: 3600, error: '当前网络发送验证码过于频繁，请稍后再试。' };
  }
  return null;
}

async function totpRateLimited(
  env: Env,
  email: string,
  purpose: Purpose,
  request: Request,
): Promise<{ retryAfterSeconds: number; error: string } | null> {
  const now = Date.now();
  const latest = await env.DB.prepare(
    'SELECT created_at FROM totp_challenges WHERE email = ? AND purpose = ? ORDER BY created_at DESC LIMIT 1',
  )
    .bind(email, purpose)
    .first<{ created_at: number }>();
  if (latest && now - latest.created_at < CODE_COOLDOWN_MS) {
    return {
      retryAfterSeconds: Math.ceil((latest.created_at + CODE_COOLDOWN_MS - now) / 1000),
      error: '验证器绑定刚创建过，请稍后再试。',
    };
  }

  const windowStart = now - 60 * 60 * 1000;
  const byEmail = await env.DB.prepare(
    'SELECT COUNT(*) AS count FROM totp_challenges WHERE email = ? AND purpose = ? AND created_at >= ?',
  )
    .bind(email, purpose, windowStart)
    .first<{ count: number }>();
  if (Number(byEmail?.count ?? 0) >= EMAIL_HOURLY_LIMIT) {
    return { retryAfterSeconds: 3600, error: '这个邮箱创建验证器绑定的次数过多，请稍后再试。' };
  }
  const byClient = await env.DB.prepare(
    'SELECT COUNT(*) AS count FROM totp_challenges WHERE client_key = ? AND created_at >= ?',
  )
    .bind(clientKey(request), windowStart)
    .first<{ count: number }>();
  if (Number(byClient?.count ?? 0) >= CLIENT_HOURLY_LIMIT) {
    return { retryAfterSeconds: 3600, error: '当前网络创建验证器绑定的次数过多，请稍后再试。' };
  }
  return null;
}

async function storeEmailCode(env: Env, email: string, purpose: Purpose, code: string, request: Request): Promise<number> {
  const now = Date.now();
  const expiresAt = now + CODE_TTL_MS;
  await env.DB.batch([
    env.DB.prepare('UPDATE email_verification_codes SET consumed_at = ? WHERE email = ? AND purpose = ? AND consumed_at IS NULL')
      .bind(now, email, purpose),
    env.DB.prepare(
      'INSERT INTO email_verification_codes (id, email, purpose, code_hash, client_key, attempts, expires_at, consumed_at, created_at) VALUES (?, ?, ?, ?, ?, 0, ?, NULL, ?)',
    ).bind(newId('emc'), email, purpose, await codeHash(env, email, purpose, code), clientKey(request), expiresAt, now),
    env.DB.prepare('DELETE FROM email_verification_codes WHERE created_at < ?').bind(now - 7 * 24 * 60 * 60 * 1000),
  ]);
  return expiresAt;
}

async function latestEmailCode(env: Env, email: string, purpose: Purpose): Promise<EmailCodeRow | null> {
  return env.DB.prepare(
    'SELECT id, email, purpose, code_hash, attempts, expires_at FROM email_verification_codes WHERE email = ? AND purpose = ? AND consumed_at IS NULL AND expires_at > ? ORDER BY created_at DESC LIMIT 1',
  )
    .bind(email, purpose, Date.now())
    .first<EmailCodeRow>();
}

async function rejectEmailCode(env: Env, row: EmailCodeRow): Promise<void> {
  const attempts = row.attempts + 1;
  await env.DB.prepare('UPDATE email_verification_codes SET attempts = ?, consumed_at = ? WHERE id = ?')
    .bind(attempts, attempts >= MAX_CODE_ATTEMPTS ? Date.now() : null, row.id)
    .run();
}

export async function startRegistrationEmailCode(
  env: Env,
  request: Request,
  rawEmail: string,
): Promise<AuthResult<EmailCodeStart>> {
  const email = normalizeEmail(rawEmail);
  if (!isValidEmail(email)) return { ok: false, status: 400, error: '请输入有效邮箱。' };
  if (await userExists(env, email)) return { ok: false, status: 409, error: '这个邮箱已经注册，请直接登录。' };
  const limited = await emailRateLimited(env, email, 'register', request);
  if (limited) return { ok: false, status: 429, error: limited.error };

  const code = sixDigitCode();
  try {
    await sendVerificationEmail(env, email, code);
  } catch (error) {
    if (error instanceof MailDeliveryError) return { ok: false, status: 503, error: error.message };
    console.error('Unexpected verification email error', error instanceof Error ? error.name : 'unknown');
    return { ok: false, status: 503, error: '邮件发送失败，请稍后重试或改用验证器。' };
  }
  const expiresAt = await storeEmailCode(env, email, 'register', code, request);
  return { ok: true, status: 200, value: { ok: true, expiresAt, retryAfterSeconds: CODE_COOLDOWN_MS / 1000 } };
}

async function createParentAccount(
  env: Env,
  request: Request,
  email: string,
  password: string,
  consentVersion: string,
  method: 'email' | 'totp',
  extraStatements: ReturnType<Env['DB']['prepare']>[] = [],
  requestedUserId?: string,
): Promise<VerifiedParent> {
  const now = Date.now();
  const user: UserRow = {
    id: requestedUserId ?? newId('usr'),
    email,
    email_verified: method === 'email' ? 1 : 0,
    verified_at: now,
    verification_method: method,
    role: 'parent',
    consent_version: consentVersion.trim(),
    consent_timestamp: now,
  };
  await env.DB.batch([
    env.DB.prepare(
      'INSERT INTO "user" (id, email, email_verified, verified_at, verification_method, role, consent_version, consent_timestamp, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).bind(
      user.id,
      user.email,
      user.email_verified,
      user.verified_at,
      user.verification_method,
      user.role,
      user.consent_version,
      user.consent_timestamp,
      now,
      now,
    ),
    env.DB.prepare(
      'INSERT INTO account (id, user_id, account_id, provider_id, password, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).bind(newId('acc'), user.id, email, 'credential', await hashPassword(password), now, now),
    ...extraStatements,
  ]);
  return { user: publicUser(user), cookie: await createParentSession(env, user.id, request) };
}

export async function registerWithEmailCode(
  env: Env,
  request: Request,
  rawEmail: string,
  password: string,
  consentVersion: string,
  rawCode: string,
): Promise<AuthResult<VerifiedParent>> {
  const email = normalizeEmail(rawEmail);
  const invalid = validateRegistration(email, password, consentVersion);
  if (invalid) return { ok: false, status: 400, error: invalid };
  if (await userExists(env, email)) return { ok: false, status: 409, error: '这个邮箱已经注册，请直接登录。' };

  const row = await latestEmailCode(env, email, 'register');
  if (!row || row.attempts >= MAX_CODE_ATTEMPTS) return { ok: false, status: 400, error: '验证码已失效，请重新获取。' };
  const expected = await codeHash(env, email, 'register', normalizeCode(rawCode));
  if (!constantTimeEqual(expected, row.code_hash)) {
    await rejectEmailCode(env, row);
    return { ok: false, status: 400, error: '验证码不正确。' };
  }

  try {
    const created = await createParentAccount(env, request, email, password, consentVersion, 'email', [
      env.DB.prepare('UPDATE email_verification_codes SET consumed_at = ? WHERE id = ?').bind(Date.now(), row.id),
    ]);
    return { ok: true, status: 201, value: created };
  } catch (error) {
    if (error instanceof Error && /unique/i.test(error.message)) {
      return { ok: false, status: 409, error: '这个邮箱已经注册，请直接登录。' };
    }
    throw error;
  }
}

export async function startLoginEmailCode(
  env: Env,
  request: Request,
  rawEmail: string,
  password: string,
): Promise<AuthResult<EmailCodeStart>> {
  const email = normalizeEmail(rawEmail);
  const user = await credentialUser(env, email, password);
  if (!user) return { ok: false, status: 404, error: '邮箱或密码不正确。' };
  if (user.verified_at != null) return { ok: false, status: 409, error: '该账号已经完成验证，请直接登录。' };

  const limited = await emailRateLimited(env, email, 'login', request);
  if (limited) return { ok: false, status: 429, error: limited.error };
  const code = sixDigitCode();
  try {
    await sendVerificationEmail(env, email, code);
  } catch (error) {
    if (error instanceof MailDeliveryError) return { ok: false, status: 503, error: error.message };
    console.error('Unexpected verification email error', error instanceof Error ? error.name : 'unknown');
    return { ok: false, status: 503, error: '邮件发送失败，请稍后重试或改用验证器。' };
  }
  const expiresAt = await storeEmailCode(env, email, 'login', code, request);
  return { ok: true, status: 200, value: { ok: true, expiresAt, retryAfterSeconds: CODE_COOLDOWN_MS / 1000 } };
}

export async function loginWithEmailCode(
  env: Env,
  request: Request,
  rawEmail: string,
  password: string,
  rawCode: string,
): Promise<AuthResult<VerifiedParent>> {
  const email = normalizeEmail(rawEmail);
  const user = await credentialUser(env, email, password);
  if (!user) return { ok: false, status: 404, error: '邮箱或密码不正确。' };
  if (user.verified_at != null) return { ok: false, status: 409, error: '该账号已经完成验证，请直接登录。' };
  const row = await latestEmailCode(env, email, 'login');
  if (!row || row.attempts >= MAX_CODE_ATTEMPTS) return { ok: false, status: 400, error: '验证码已失效，请重新获取。' };
  const expected = await codeHash(env, email, 'login', normalizeCode(rawCode));
  if (!constantTimeEqual(expected, row.code_hash)) {
    await rejectEmailCode(env, row);
    return { ok: false, status: 400, error: '验证码不正确。' };
  }

  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare('UPDATE "user" SET email_verified = 1, verified_at = ?, verification_method = ?, updated_at = ? WHERE id = ?')
      .bind(now, 'email', now, user.id),
    env.DB.prepare('UPDATE email_verification_codes SET consumed_at = ? WHERE id = ?').bind(now, row.id),
  ]);
  return {
    ok: true,
    status: 200,
    value: { user: publicUser({ ...user, email_verified: 1, verified_at: now, verification_method: 'email' }), cookie: await createParentSession(env, user.id, request) },
  };
}

async function createTotpChallenge(
  env: Env,
  request: Request,
  email: string,
  purpose: Purpose,
): Promise<AuthResult<TotpSetup>> {
  const limited = await totpRateLimited(env, email, purpose, request);
  if (limited) return { ok: false, status: 429, error: limited.error };

  const now = Date.now();
  const expiresAt = now + CODE_TTL_MS;
  const secret = newTotpSecret();
  const recoveryCodes = newRecoveryCodes();
  const recoveryHashes = await Promise.all(recoveryCodes.map((code) => hashRecoveryCode(env, code)));
  const encrypted = await encryptTotpSecret(env, secret);
  const challengeId = newId('tpc');
  await env.DB.batch([
    env.DB.prepare('UPDATE totp_challenges SET consumed_at = ? WHERE email = ? AND purpose = ? AND consumed_at IS NULL')
      .bind(now, email, purpose),
    env.DB.prepare(
      'INSERT INTO totp_challenges (id, email, purpose, secret_cipher, secret_iv, recovery_hashes_json, client_key, attempts, expires_at, consumed_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, NULL, ?)',
    ).bind(challengeId, email, purpose, encrypted.cipher, encrypted.iv, JSON.stringify(recoveryHashes), clientKey(request), expiresAt, now),
    env.DB.prepare('DELETE FROM totp_challenges WHERE created_at < ?').bind(now - 7 * 24 * 60 * 60 * 1000),
  ]);
  return {
    ok: true,
    status: 200,
    value: {
      challengeId,
      secret: formatTotpSecret(secret),
      otpauthUri: otpauthUri(email, secret),
      recoveryCodes,
      expiresAt,
    },
  };
}

export async function startRegistrationTotp(
  env: Env,
  request: Request,
  rawEmail: string,
  password: string,
  consentVersion: string,
): Promise<AuthResult<TotpSetup>> {
  const email = normalizeEmail(rawEmail);
  const invalid = validateRegistration(email, password, consentVersion);
  if (invalid) return { ok: false, status: 400, error: invalid };
  if (await userExists(env, email)) return { ok: false, status: 409, error: '这个邮箱已经注册，请直接登录。' };
  return createTotpChallenge(env, request, email, 'register');
}

export async function startLoginTotp(
  env: Env,
  request: Request,
  rawEmail: string,
  password: string,
): Promise<AuthResult<TotpSetup>> {
  const email = normalizeEmail(rawEmail);
  const user = await credentialUser(env, email, password);
  if (!user) return { ok: false, status: 404, error: '邮箱或密码不正确。' };
  if (user.verified_at != null) return { ok: false, status: 409, error: '该账号已经完成验证，请直接登录。' };
  return createTotpChallenge(env, request, email, 'login');
}

async function challengeFor(
  env: Env,
  challengeId: string,
  email: string,
  purpose: Purpose,
): Promise<TotpChallengeRow | null> {
  return env.DB.prepare(
    'SELECT id, email, purpose, secret_cipher, secret_iv, recovery_hashes_json, attempts, expires_at FROM totp_challenges WHERE id = ? AND email = ? AND purpose = ? AND consumed_at IS NULL AND expires_at > ?',
  )
    .bind(challengeId, email, purpose, Date.now())
    .first<TotpChallengeRow>();
}

async function rejectTotpChallenge(env: Env, row: TotpChallengeRow): Promise<void> {
  const attempts = row.attempts + 1;
  await env.DB.prepare('UPDATE totp_challenges SET attempts = ?, consumed_at = ? WHERE id = ?')
    .bind(attempts, attempts >= MAX_CODE_ATTEMPTS ? Date.now() : null, row.id)
    .run();
}

async function verifyChallengeCode(
  env: Env,
  row: TotpChallengeRow,
  rawCode: string,
): Promise<{ ok: true; usedRecoveryHash: string | null } | { ok: false }> {
  const secret = await decryptTotpSecret(env, row.secret_cipher, row.secret_iv);
  const code = rawCode.trim();
  if (/^\d{6}$/.test(code) && (await verifyTotp(secret, code))) return { ok: true, usedRecoveryHash: null };

  const hashes = JSON.parse(row.recovery_hashes_json) as string[];
  const candidate = await hashRecoveryCode(env, normalizeRecoveryCode(code));
  const matched = hashes.find((hash) => constantTimeEqual(hash, candidate)) ?? null;
  return matched ? { ok: true, usedRecoveryHash: matched } : { ok: false };
}

function recoveryStatements(
  env: Env,
  userId: string,
  hashes: string[],
  usedHash: string | null,
  now: number,
): ReturnType<Env['DB']['prepare']>[] {
  return hashes.map((hash) => env.DB.prepare(
    'INSERT INTO user_recovery_codes (id, user_id, code_hash, used_at, created_at) VALUES (?, ?, ?, ?, ?)',
  ).bind(newId('rvc'), userId, hash, hash === usedHash ? now : null, now));
}

function authenticatorStatement(env: Env, userId: string, row: TotpChallengeRow, now: number): ReturnType<Env['DB']['prepare']> {
  return env.DB.prepare(
    'INSERT INTO user_authenticators (user_id, secret_cipher, secret_iv, verified_at, created_at) VALUES (?, ?, ?, ?, ?)',
  ).bind(userId, row.secret_cipher, row.secret_iv, now, now);
}

export async function verifyRegistrationTotp(
  env: Env,
  request: Request,
  rawEmail: string,
  password: string,
  consentVersion: string,
  challengeId: string,
  code: string,
): Promise<AuthResult<VerifiedParent>> {
  const email = normalizeEmail(rawEmail);
  const invalid = validateRegistration(email, password, consentVersion);
  if (invalid) return { ok: false, status: 400, error: invalid };
  if (await userExists(env, email)) return { ok: false, status: 409, error: '这个邮箱已经注册，请直接登录。' };
  const row = await challengeFor(env, challengeId, email, 'register');
  if (!row || row.attempts >= MAX_CODE_ATTEMPTS) return { ok: false, status: 400, error: '验证器绑定已失效，请重新开始。' };
  const checked = await verifyChallengeCode(env, row, code);
  if (!checked.ok) {
    await rejectTotpChallenge(env, row);
    return { ok: false, status: 400, error: '动态码或恢复码不正确。' };
  }

  const now = Date.now();
  const userId = newId('usr');
  const hashes = JSON.parse(row.recovery_hashes_json) as string[];
  const statements = [
    env.DB.prepare('UPDATE totp_challenges SET consumed_at = ? WHERE id = ?').bind(now, row.id),
  ];
  try {
    const created = await createParentAccount(
      env,
      request,
      email,
      password,
      consentVersion,
      'totp',
      [
        env.DB.prepare(
          'INSERT INTO user_authenticators (user_id, secret_cipher, secret_iv, verified_at, created_at) VALUES (?, ?, ?, ?, ?)',
        ).bind(userId, row.secret_cipher, row.secret_iv, now, now),
        ...recoveryStatements(env, userId, hashes, checked.usedRecoveryHash, now),
        ...statements,
      ],
      userId,
    );
    return { ok: true, status: 201, value: created };
  } catch (error) {
    if (error instanceof Error && /unique/i.test(error.message)) {
      return { ok: false, status: 409, error: '这个邮箱已经注册，请直接登录。' };
    }
    throw error;
  }
}

export async function verifyLoginTotp(
  env: Env,
  request: Request,
  rawEmail: string,
  password: string,
  challengeId: string,
  code: string,
): Promise<AuthResult<VerifiedParent>> {
  const email = normalizeEmail(rawEmail);
  const user = await credentialUser(env, email, password);
  if (!user) return { ok: false, status: 404, error: '邮箱或密码不正确。' };
  if (user.verified_at != null) return { ok: false, status: 409, error: '该账号已经完成验证，请直接登录。' };
  const row = await challengeFor(env, challengeId, email, 'login');
  if (!row || row.attempts >= MAX_CODE_ATTEMPTS) return { ok: false, status: 400, error: '验证器绑定已失效，请重新开始。' };
  const checked = await verifyChallengeCode(env, row, code);
  if (!checked.ok) {
    await rejectTotpChallenge(env, row);
    return { ok: false, status: 400, error: '动态码或恢复码不正确。' };
  }

  const now = Date.now();
  const hashes = JSON.parse(row.recovery_hashes_json) as string[];
  await env.DB.batch([
    env.DB.prepare('UPDATE "user" SET verified_at = ?, verification_method = ?, updated_at = ? WHERE id = ?')
      .bind(now, 'totp', now, user.id),
    env.DB.prepare('UPDATE totp_challenges SET consumed_at = ? WHERE id = ?').bind(now, row.id),
    authenticatorStatement(env, user.id, row, now),
    ...recoveryStatements(env, user.id, hashes, checked.usedRecoveryHash, now),
  ]);
  return {
    ok: true,
    status: 200,
    value: {
      user: publicUser({ ...user, verified_at: now, verification_method: 'totp' }),
      cookie: await createParentSession(env, user.id, request),
    },
  };
}
