import { useEffect, useState } from 'react';
import { apiClient } from '../api/client';
import type { ParentProfileCard, ParentUser } from '../../../shared/contracts.ts';
import { avatarEmoji } from './AuthScreen';
import { saveSystem } from '../systems/SaveSystem';
import type { SaveData } from '../systems/types';

interface Props {
  user: ParentUser;
  onLogout(): void;
}

export function ParentDashboard({ user, onLogout }: Props): JSX.Element {
  const [profiles, setProfiles] = useState<ParentProfileCard[]>([]);
  const [name, setName] = useState('');
  const [avatar, setAvatar] = useState('sprout');
  const [grade, setGrade] = useState(4);
  const [familyCode, setFamilyCode] = useState<{ profileId: string; code: string; expiresAt: number } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [legacy, setLegacy] = useState<SaveData | null>(null);

  const refresh = async () => {
    setBusy(true);
    setError('');
    try {
      const result = await apiClient.parentProfiles();
      setProfiles(result.profiles);
    } catch (err) {
      setError(err instanceof Error ? err.message : '无法读取家长仪表盘。');
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    setLegacy(saveSystem.loadLegacy());
    void refresh();
  }, []);

  const create = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await apiClient.createProfile(name, avatar, grade);
      setName('');
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : '创建档案失败。');
    } finally {
      setBusy(false);
    }
  };

  const makeCode = async (profileId: string) => {
    setBusy(true);
    setError('');
    try {
      const result = await apiClient.createFamilyCode();
      setFamilyCode({ profileId, code: result.code, expiresAt: result.expiresAt });
    } catch (err) {
      setError(err instanceof Error ? err.message : '生成家庭码失败。');
    } finally {
      setBusy(false);
    }
  };

  const approve = async (profileId: string) => {
    setBusy(true);
    setError('');
    try {
      await apiClient.approveComprehensive(profileId);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : '审批失败。');
    } finally {
      setBusy(false);
    }
  };

  const importLocal = async (profile: ParentProfileCard) => {
    if (!legacy) return;
    const harvests = Object.values(legacy.farms).reduce(
      (sum, farm) => sum + Object.values(farm.harvests).reduce((a, b) => a + b, 0),
      0,
    );
    if (!window.confirm(`把本浏览器的旧存档导入「${profile.displayName}」？其中已有 ${harvests} 个收获记录。现有云端进度会被旧存档覆盖。`)) return;
    setBusy(true);
    setError('');
    try {
      await apiClient.importLocalState(profile.id, legacy);
      saveSystem.clearLegacy();
      setLegacy(null);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : '导入旧存档失败。');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="dashboard-page">
      <header className="dashboard-bar">
        <div>
          <p className="eyebrow">家长仪表盘</p>
          <h1>{user.email}</h1>
        </div>
        <div className="dashboard-actions">
          <button onClick={() => void refresh()} disabled={busy}>刷新</button>
          <button onClick={() => void apiClient.logoutParent().then(onLogout)}>退出</button>
        </div>
      </header>

      <section className="dashboard-grid">
        <aside className="panel create-profile">
          <h2>创建学生档案</h2>
          <p>只填写昵称、头像和年级，不收集真实姓名或学生邮箱。</p>
          <form onSubmit={create} className="auth-form">
            <label>
              昵称
              <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={24} placeholder="小禾" />
            </label>
            <label>
              头像
              <select value={avatar} onChange={(e) => setAvatar(e.target.value)}>
                {['sprout', 'fox', 'owl', 'cat', 'star', 'cloud'].map((id) => (
                  <option key={id} value={id}>{avatarEmoji(id)} {id}</option>
                ))}
              </select>
            </label>
            <label>
              年级
              <input type="number" min={1} max={12} value={grade} onChange={(e) => setGrade(Number(e.target.value))} />
            </label>
            <button className="primary wide" disabled={busy}>创建档案</button>
          </form>
        </aside>

        <section className="profile-list" aria-live="polite">
          {profiles.length === 0 ? <p className="empty-state">还没有学生档案。先创建一个，再生成家庭码。</p> : null}
          {profiles.map((profile) => (
            <ProfileCard
              key={profile.id}
              profile={profile}
              familyCode={familyCode?.profileId === profile.id ? familyCode : null}
              busy={busy}
              onCode={() => void makeCode(profile.id)}
              onApprove={() => void approve(profile.id)}
              canImport={!!legacy}
              onImport={() => void importLocal(profile)}
              onRefresh={refresh}
            />
          ))}
        </section>
      </section>
      {error ? <p className="form-error dashboard-error" role="alert">{error}</p> : null}
    </main>
  );
}

function ProfileCard({
  profile,
  familyCode,
  busy,
  onCode,
  onApprove,
  canImport,
  onImport,
  onRefresh,
}: {
  profile: ParentProfileCard;
  familyCode: { code: string; expiresAt: number } | null;
  busy: boolean;
  onCode(): void;
  onApprove(): void;
  canImport: boolean;
  onImport(): void;
  onRefresh(): Promise<void>;
}): JSX.Element {
  const [limit, setLimit] = useState(profile.dailyLimitMinutes);
  const used = Math.round(profile.dailySeconds / 60);
  const over = profile.dailySeconds >= profile.dailyLimitMinutes * 60;

  return (
    <article className="panel profile-card">
      <div className="profile-head">
        <div className="profile-avatar" aria-hidden="true">{avatarEmoji(profile.avatar)}</div>
        <div>
          <h2>{profile.displayName}</h2>
          <p>{profile.grade} 年级 · {profile.currentSubject}</p>
        </div>
        <div className="usage-pill">{used}/{profile.dailyLimitMinutes} 分钟{over ? ' · 已超时' : ''}</div>
      </div>

      <div className="stat-row">
        <span>数学 Lv.{profile.levels.math}</span>
        <span>英语 Lv.{profile.levels.english}</span>
        <span>科学 Lv.{profile.levels.science}</span>
        <span>待复习 {profile.dueReviews}</span>
        <span>收获 {profile.harvested}</span>
        <span>7 天完成率 {Math.round(profile.sevenDayCompletion * 100)}%</span>
      </div>

      <div className={`readiness-box ${profile.readiness.unlocked ? 'unlocked' : profile.readiness.ready ? 'ready' : ''}`}>
        <strong>综合农场：{profile.readiness.unlocked ? '已开启' : profile.readiness.ready ? '等待家长确认' : '准备中'}</strong>
        <span>准备度检查 {profile.readiness.checkScore} · 保持率条件 {profile.readiness.path ?? '未满足'}</span>
        {!profile.readiness.unlocked && profile.readiness.missing.length ? (
          <ul>{profile.readiness.missing.map((item) => <li key={item}>{item}</li>)}</ul>
        ) : null}
        {profile.readiness.ready && !profile.readiness.unlocked ? (
          <button className="primary" onClick={onApprove} disabled={busy}>确认开启综合农场</button>
        ) : null}
      </div>

      <div className="profile-controls">
        <label>
          每日时长（分钟）
          <input type="number" min={5} max={240} value={limit} onChange={(e) => setLimit(Number(e.target.value))} />
        </label>
        <button
          onClick={() => void apiClient.updateProfileSettings(profile.id, limit).then(onRefresh)}
          disabled={busy || limit === profile.dailyLimitMinutes}
        >
          保存时长
        </button>
        <button className="primary" onClick={onCode} disabled={busy}>生成家庭码</button>
        {canImport ? <button onClick={onImport} disabled={busy}>导入本机旧存档</button> : null}
      </div>
      {familyCode ? (
        <div className="family-code">
          <span>家庭码</span>
          <strong>{familyCode.code}</strong>
          <small>15 分钟内有效，输入后选择 {profile.displayName} 的档案。</small>
        </div>
      ) : null}
    </article>
  );
}
