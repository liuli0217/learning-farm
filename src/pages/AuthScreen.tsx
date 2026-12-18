import { useEffect, useState } from 'react';
import { apiClient } from '../api/client';
import type { ParentUser, StudentProfile, TotpSetupResponse } from '../../shared/contracts.ts';

const CONSENT_VERSION = 'parent-terms-2026-12';

interface Props {
  onParent(user: ParentUser): void;
  onStudent(profile: StudentProfile): void;
}

type Mode = 'login' | 'register' | 'student';
type ParentStep = 'credentials' | 'register-email' | 'login-choice' | 'login-email' | 'totp-setup';
type TotpSource = 'register' | 'login';

export function AuthScreen({ onParent, onStudent }: Props): JSX.Element {
  const [mode, setMode] = useState<Mode>('login');
  const [parentStep, setParentStep] = useState<ParentStep>('credentials');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [consent, setConsent] = useState(false);
  const [familyCode, setFamilyCode] = useState('');
  const [verificationCode, setVerificationCode] = useState('');
  const [profiles, setProfiles] = useState<Array<Pick<StudentProfile, 'id' | 'displayName' | 'avatar' | 'grade'>>>([]);
  const [selectionToken, setSelectionToken] = useState('');
  const [totpSetup, setTotpSetup] = useState<TotpSetupResponse | null>(null);
  const [totpSource, setTotpSource] = useState<TotpSource>('register');
  const [recoverySaved, setRecoverySaved] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setInterval(() => setCooldown((value) => Math.max(0, value - 1)), 1000);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await task();
    } catch (err) {
      setError(err instanceof Error ? err.message : '请求失败，请稍后重试。');
    } finally {
      setBusy(false);
    }
  };

  const switchMode = (next: Mode) => {
    setMode(next);
    setParentStep('credentials');
    setVerificationCode('');
    setTotpSetup(null);
    setRecoverySaved(false);
    setCooldown(0);
    setError('');
    setProfiles([]);
    setSelectionToken('');
  };

  const backToCredentials = () => {
    setParentStep('credentials');
    setVerificationCode('');
    setTotpSetup(null);
    setRecoverySaved(false);
    setCooldown(0);
    setError('');
  };

  const submitCredentials = (event: React.FormEvent) => {
    event.preventDefault();
    void run(async () => {
      if (mode === 'register') {
        const result = await apiClient.startRegistrationCode(email);
        setParentStep('register-email');
        setVerificationCode('');
        setCooldown(result.retryAfterSeconds);
        return;
      }
      const result = await apiClient.login(email, password);
      if ('verificationRequired' in result) {
        setParentStep('login-choice');
        return;
      }
      onParent(result.user);
    });
  };

  const resendRegistrationCode = () => {
    void run(async () => {
      const result = await apiClient.startRegistrationCode(email);
      setVerificationCode('');
      setCooldown(result.retryAfterSeconds);
    });
  };

  const submitRegistrationCode = (event: React.FormEvent) => {
    event.preventDefault();
    void run(async () => {
      const result = await apiClient.register(email, password, CONSENT_VERSION, verificationCode);
      onParent(result.user);
    });
  };

  const requestLoginCode = () => {
    void run(async () => {
      const result = await apiClient.startLoginCode(email, password);
      setParentStep('login-email');
      setVerificationCode('');
      setCooldown(result.retryAfterSeconds);
    });
  };

  const resendLoginCode = () => {
    void run(async () => {
      const result = await apiClient.startLoginCode(email, password);
      setVerificationCode('');
      setCooldown(result.retryAfterSeconds);
    });
  };

  const submitLoginCode = (event: React.FormEvent) => {
    event.preventDefault();
    void run(async () => {
      const result = await apiClient.verifyLoginCode(email, password, verificationCode);
      onParent(result.user);
    });
  };

  const startTotp = (source: TotpSource) => {
    void run(async () => {
      const result =
        source === 'register'
          ? await apiClient.startRegistrationTotp(email, password, CONSENT_VERSION)
          : await apiClient.startLoginTotp(email, password);
      setTotpSource(source);
      setTotpSetup(result);
      setRecoverySaved(false);
      setVerificationCode('');
      setParentStep('totp-setup');
    });
  };

  const submitTotp = (event: React.FormEvent) => {
    event.preventDefault();
    if (!totpSetup) return;
    if (!recoverySaved) {
      setError('请先保存恢复码，再完成验证。');
      return;
    }
    void run(async () => {
      const result =
        totpSource === 'register'
          ? await apiClient.verifyRegistrationTotp(email, password, CONSENT_VERSION, totpSetup.challengeId, verificationCode)
          : await apiClient.verifyLoginTotp(email, password, totpSetup.challengeId, verificationCode);
      onParent(result.user);
    });
  };

  const redeem = () => {
    void run(async () => {
      const result = await apiClient.redeemFamilyCode(familyCode);
      setProfiles(result.profiles);
      setSelectionToken(result.selectionToken);
    });
  };

  const select = (profileId: string) => {
    void run(async () => {
      const result = await apiClient.selectProfile(selectionToken, profileId);
      onStudent(result.profile);
    });
  };

  const copySetupLink = () => {
    if (!totpSetup) return;
    void navigator.clipboard?.writeText(totpSetup.otpauthUri).catch(() => {
      setError('无法自动复制，请手动选择密钥录入验证器。');
    });
  };

  const resendLabel = cooldown > 0 ? `重新发送（${cooldown}s）` : '重新发送验证码';

  return (
    <main className="auth-page">
      <section className="auth-card">
        <div className="auth-brand">
          <div className="sprout-mark" aria-hidden="true">🌱</div>
          <div>
            <h1>学习农场</h1>
            <p>种下知识点，复习后收获。家长账号创建档案，学生用家庭码进入自己的农场。</p>
          </div>
        </div>
        <nav className="auth-tabs" aria-label="登录方式">
          <button type="button" className={mode === 'login' ? 'active' : ''} onClick={() => switchMode('login')} disabled={busy}>家长登录</button>
          <button type="button" className={mode === 'register' ? 'active' : ''} onClick={() => switchMode('register')} disabled={busy}>家长注册</button>
          <button type="button" className={mode === 'student' ? 'active' : ''} onClick={() => switchMode('student')} disabled={busy}>学生入口</button>
        </nav>

        {mode === 'student' ? (
          <div className="auth-form">
            <label>
              家庭码
              <input
                value={familyCode}
                onChange={(event) => setFamilyCode(event.target.value.toUpperCase())}
                placeholder="例如 ABCDEFGH"
                maxLength={12}
                autoCapitalize="characters"
              />
            </label>
            <button className="primary wide" onClick={redeem} disabled={busy || familyCode.trim().length < 6}>
              {busy ? '查询中…' : '查找学生档案'}
            </button>
            {profiles.length ? (
              <div className="profile-picker">
                <p>选择你的档案：</p>
                {profiles.map((profile) => (
                  <button key={profile.id} className="profile-choice" onClick={() => select(profile.id)} disabled={busy}>
                    <span aria-hidden="true">{avatarEmoji(profile.avatar)}</span>
                    <strong>{profile.displayName}</strong>
                    <small>{profile.grade} 年级</small>
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        ) : parentStep === 'credentials' ? (
          <form className="auth-form" onSubmit={submitCredentials}>
            <label>
              家长邮箱
              <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} required autoComplete="email" />
            </label>
            <label>
              密码
              <input
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
                minLength={8}
                autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
              />
            </label>
            {mode === 'register' ? (
              <label className="check-line">
                <input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} required />
                我已阅读并同意家长条款（{CONSENT_VERSION}）。学生档案只填写昵称、头像和年级。
              </label>
            ) : null}
            <button className="primary wide" disabled={busy}>
              {busy ? '请稍候…' : mode === 'register' ? '发送邮箱验证码' : '登录'}
            </button>
            {mode === 'register' ? (
              <button type="button" className="secondary wide" onClick={() => startTotp('register')} disabled={busy}>
                收不到邮件？改用验证器
              </button>
            ) : null}
          </form>
        ) : parentStep === 'register-email' ? (
          <div className="auth-form">
            <div className="auth-step-head">
              <strong>验证家长邮箱</strong>
              <p>验证码已发送到 {email}，10 分钟内有效。</p>
            </div>
            <form className="auth-form" onSubmit={submitRegistrationCode}>
              <label>
                邮箱验证码
                <input
                  value={verificationCode}
                  onChange={(event) => setVerificationCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  placeholder="6 位数字"
                  required
                />
              </label>
              <button className="primary wide" disabled={busy || verificationCode.length !== 6}>
                {busy ? '验证中…' : '完成注册'}
              </button>
            </form>
            <div className="auth-actions">
              <button type="button" className="link-button" onClick={resendRegistrationCode} disabled={busy || cooldown > 0}>{resendLabel}</button>
              <button type="button" className="link-button" onClick={() => startTotp('register')} disabled={busy}>改用验证器</button>
              <button type="button" className="link-button" onClick={backToCredentials} disabled={busy}>修改信息</button>
            </div>
          </div>
        ) : parentStep === 'login-choice' ? (
          <div className="auth-form">
            <div className="auth-step-head">
              <strong>这个账号需要先完成验证</strong>
              <p>可以接收邮箱验证码，或改用 Microsoft/Google Authenticator 等验证器。</p>
            </div>
            <button className="primary wide" onClick={requestLoginCode} disabled={busy}>发送邮箱验证码</button>
            <button className="secondary wide" onClick={() => startTotp('login')} disabled={busy}>改用验证器</button>
            <button className="link-button" onClick={backToCredentials} disabled={busy}>返回登录</button>
          </div>
        ) : parentStep === 'login-email' ? (
          <div className="auth-form">
            <div className="auth-step-head">
              <strong>验证家长邮箱</strong>
              <p>验证码已发送到 {email}，10 分钟内有效。</p>
            </div>
            <form className="auth-form" onSubmit={submitLoginCode}>
              <label>
                邮箱验证码
                <input
                  value={verificationCode}
                  onChange={(event) => setVerificationCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  placeholder="6 位数字"
                  required
                />
              </label>
              <button className="primary wide" disabled={busy || verificationCode.length !== 6}>
                {busy ? '验证中…' : '验证并登录'}
              </button>
            </form>
            <div className="auth-actions">
              <button type="button" className="link-button" onClick={resendLoginCode} disabled={busy || cooldown > 0}>{resendLabel}</button>
              <button type="button" className="link-button" onClick={() => startTotp('login')} disabled={busy}>改用验证器</button>
              <button type="button" className="link-button" onClick={backToCredentials} disabled={busy}>返回登录</button>
            </div>
          </div>
        ) : totpSetup ? (
          <div className="auth-form">
            <div className="auth-step-head">
              <strong>绑定验证器</strong>
              <p>在 Microsoft Authenticator、Google Authenticator 或其他 TOTP 应用中手动添加以下账户。</p>
            </div>
            <div className="setup-box">
              <span>账户</span>
              <code>{email}</code>
              <span>密钥</span>
              <code className="setup-secret">{totpSetup.secret}</code>
              <span>时间设置</span>
              <code>基于时间 · 6 位 · 30 秒</code>
            </div>
            <button type="button" className="secondary wide" onClick={copySetupLink} disabled={busy}>复制 otpauth 绑定链接</button>
            <div className="recovery-box">
              <strong>一次性恢复码</strong>
              <p>请现在保存。恢复码只在本次显示，可在动态码不可用时完成本次验证。</p>
              <div className="recovery-codes">
                {totpSetup.recoveryCodes.map((recoveryCode) => <code key={recoveryCode}>{recoveryCode}</code>)}
              </div>
            </div>
            <form className="auth-form" onSubmit={submitTotp}>
              <label className="check-line">
                <input type="checkbox" checked={recoverySaved} onChange={(event) => setRecoverySaved(event.target.checked)} />
                我已保存恢复码，并已把密钥添加到验证器。
              </label>
              <label>
                动态码或恢复码
                <input
                  value={verificationCode}
                  onChange={(event) => setVerificationCode(event.target.value.toUpperCase())}
                  autoComplete="one-time-code"
                  maxLength={16}
                  placeholder="6 位动态码或 XXXX-XXXX"
                  required
                />
              </label>
              <button className="primary wide" disabled={busy || !recoverySaved}>{busy ? '验证中…' : '完成验证'}</button>
            </form>
            <button type="button" className="link-button" onClick={backToCredentials} disabled={busy}>返回修改信息</button>
          </div>
        ) : null}

        {error ? <p className="form-error" role="alert">{error}</p> : null}
        <p className="auth-foot">A 阶段不提供游客模式。学生进度保存在家长账号下，离线时只能查看已缓存内容。</p>
      </section>
    </main>
  );
}

export function avatarEmoji(avatar: string): string {
  return ({ sprout: '🌱', fox: '🦊', owl: '🦉', cat: '🐱', star: '⭐', cloud: '☁️' } as Record<string, string>)[avatar] ?? '🌱';
}
