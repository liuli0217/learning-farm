import { useState } from 'react';
import { apiClient } from '../api/client';
import type { ParentUser, StudentProfile } from '../../../shared/contracts.ts';

const CONSENT_VERSION = 'parent-terms-2026-12';

interface Props {
  onParent(user: ParentUser): void;
  onStudent(profile: StudentProfile): void;
}

type Mode = 'login' | 'register' | 'student';

export function AuthScreen({ onParent, onStudent }: Props): JSX.Element {
  const [mode, setMode] = useState<Mode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [consent, setConsent] = useState(false);
  const [code, setCode] = useState('');
  const [profiles, setProfiles] = useState<Array<Pick<StudentProfile, 'id' | 'displayName' | 'avatar' | 'grade'>>>([]);
  const [selectionToken, setSelectionToken] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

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

  const submitParent = (event: React.FormEvent) => {
    event.preventDefault();
    void run(async () => {
      const result =
        mode === 'register'
          ? await apiClient.register(email, password, CONSENT_VERSION)
          : await apiClient.login(email, password);
      onParent(result.user);
    });
  };

  const redeem = () => {
    void run(async () => {
      const result = await apiClient.redeemFamilyCode(code);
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
          <button className={mode === 'login' ? 'active' : ''} onClick={() => setMode('login')}>家长登录</button>
          <button className={mode === 'register' ? 'active' : ''} onClick={() => setMode('register')}>家长注册</button>
          <button className={mode === 'student' ? 'active' : ''} onClick={() => setMode('student')}>学生入口</button>
        </nav>

        {mode !== 'student' ? (
          <form className="auth-form" onSubmit={submitParent}>
            <label>
              家长邮箱
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" />
            </label>
            <label>
              密码
              <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} autoComplete={mode === 'register' ? 'new-password' : 'current-password'} />
            </label>
            {mode === 'register' ? (
              <label className="check-line">
                <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} required />
                我已阅读并同意家长条款（{CONSENT_VERSION}）。学生档案只填写昵称、头像和年级。
              </label>
            ) : null}
            <button className="primary wide" disabled={busy}>{busy ? '请稍候…' : mode === 'register' ? '创建家长账号' : '登录'}</button>
          </form>
        ) : (
          <div className="auth-form">
            <label>
              家庭码
              <input
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                placeholder="例如 ABCDEFGH"
                maxLength={12}
                autoCapitalize="characters"
              />
            </label>
            <button className="primary wide" onClick={redeem} disabled={busy || code.trim().length < 6}>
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
        )}
        {error ? <p className="form-error" role="alert">{error}</p> : null}
        <p className="auth-foot">A 阶段不提供游客模式。学生进度保存在家长账号下，离线时只能查看已缓存内容。</p>
      </section>
    </main>
  );
}

export function avatarEmoji(avatar: string): string {
  return ({ sprout: '🌱', fox: '🦊', owl: '🦉', cat: '🐱', star: '⭐', cloud: '☁️' } as Record<string, string>)[avatar] ?? '🌱';
}
