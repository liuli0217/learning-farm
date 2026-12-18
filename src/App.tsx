import { useEffect, useRef, useState } from 'react';
import { bootGame, gameContext } from './game/main';
import { saveSystem } from './systems/SaveSystem';
import { runScreenshot, runSelfTest } from './game/driver';
import { ApiClientError, apiClient } from './api/client';
import { startActionSync, type ActionSyncHandle } from './api/sync';
import { AuthScreen, avatarEmoji } from './pages/AuthScreen';
import { ParentDashboard } from './pages/ParentDashboard';
import { AnswerInputBar } from './ui/AnswerInputBar';
import type { ParentUser, StudentProfile } from '../shared/contracts.ts';
import type { SaveData } from './systems/types';
import './app.css';

const DRIVER = new URLSearchParams(window.location.search).get('driver');

type Screen =
  | { kind: 'loading'; message: string }
  | { kind: 'auth' }
  | { kind: 'parent'; user: ParentUser }
  | { kind: 'game'; profile: StudentProfile; state: SaveData; revision: number; readOnly: boolean; offlineReason?: string }
  | { kind: 'error'; message: string };

function requestFailure(error: unknown): string {
  if (error instanceof ApiClientError) {
    return `服务器返回 HTTP ${error.status}${error.message ? `：${error.message}` : ''}`;
  }
  return '网络连接中断或 API 暂时不可访问';
}

export default function App(): JSX.Element {
  return DRIVER ? <DriverGame /> : <SessionApp />;
}

function SessionApp(): JSX.Element {
  const [screen, setScreen] = useState<Screen>({ kind: 'loading', message: '正在连接学习农场…' });

  useEffect(() => {
    void bootstrap();
  }, []);

  const loadStudent = async (profile: StudentProfile, readOnly = false, cached?: SaveData, offlineReason?: string) => {
    saveSystem.useProfile(profile.id);
    saveSystem.rememberOfflineProfile(profile);
    if (readOnly && cached) {
      saveSystem.save(cached);
      setScreen({ kind: 'game', profile, state: cached, revision: 0, readOnly: true, offlineReason });
      return;
    }
    setScreen({ kind: 'loading', message: '正在读取农场存档…' });
    try {
      const remote = await apiClient.studentState();
      saveSystem.save(remote.state);
      setScreen({ kind: 'game', profile: remote.profile, state: remote.state, revision: remote.revision, readOnly: false });
    } catch (error) {
      const cachedProfile = saveSystem.loadOfflineProfile<StudentProfile>();
      if (cachedProfile?.id === profile.id && saveSystem.hasProfileCache(profile.id)) {
        saveSystem.useProfile(profile.id);
        const data = saveSystem.load();
        setScreen({ kind: 'game', profile: cachedProfile, state: data, revision: 0, readOnly: true, offlineReason: requestFailure(error) });
      } else {
        setScreen({ kind: 'error', message: `无法读取学生存档：${requestFailure(error)}` });
      }
    }
  };

  async function bootstrap() {
    try {
      const parent = await apiClient.parentSession();
      if (parent.user) {
        setScreen({ kind: 'parent', user: parent.user });
        return;
      }
    } catch (error) {
      if (await tryOffline(requestFailure(error))) return;
      setScreen({ kind: 'error', message: `无法连接服务器：${requestFailure(error)}` });
      return;
    }

    try {
      const student = await apiClient.studentSession();
      if (student.profile) {
        await loadStudent(student.profile);
        return;
      }
      setScreen({ kind: 'auth' });
    } catch (error) {
      if (!(await tryOffline(requestFailure(error)))) {
        setScreen({ kind: 'error', message: `无法连接服务器：${requestFailure(error)}` });
      }
    }
  }

  async function tryOffline(reason: string): Promise<boolean> {
    const profile = saveSystem.loadOfflineProfile<StudentProfile>();
    if (!profile || !saveSystem.hasProfileCache(profile.id)) return false;
    await loadStudent(profile, true, undefined, reason);
    return true;
  }

  const leaveStudent = () => {
    saveSystem.clearOfflineProfile();
    setScreen({ kind: 'auth' });
  };

  if (screen.kind === 'loading') {
    return (
      <main className="center-page">
        <div className="loading-card"><span className="sprout-mark">🌱</span><p>{screen.message}</p></div>
      </main>
    );
  }
  if (screen.kind === 'error') {
    return (
      <main className="center-page">
        <section className="auth-card compact">
          <h1>暂时打不开农场</h1>
          <p className="form-error" role="alert">{screen.message}</p>
          <button className="primary wide" onClick={() => window.location.reload()}>重试</button>
        </section>
      </main>
    );
  }
  if (screen.kind === 'parent') {
    return <ParentDashboard user={screen.user} onLogout={() => setScreen({ kind: 'auth' })} />;
  }
  if (screen.kind === 'game') {
    return (
      <RemoteGame
        profile={screen.profile}
        state={screen.state}
        revision={screen.revision}
        readOnly={screen.readOnly}
        offlineReason={screen.offlineReason}
        onExit={leaveStudent}
      />
    );
  }
  return (
    <AuthScreen
      onParent={(user) => setScreen({ kind: 'parent', user })}
      onStudent={(profile) => {
        setScreen({ kind: 'loading', message: '正在打开你的农场…' });
        void loadStudent(profile);
      }}
    />
  );
}

function RemoteGame({
  profile,
  state,
  revision,
  readOnly,
  offlineReason,
  onExit,
}: {
  profile: StudentProfile;
  state: SaveData;
  revision: number;
  readOnly: boolean;
  offlineReason?: string;
  onExit(): void;
}): JSX.Element {
  const holder = useRef<HTMLDivElement>(null);
  const syncRef = useRef<ActionSyncHandle | null>(null);
  const leaving = useRef(false);
  const [status, setStatus] = useState(readOnly ? '离线只读：联网后刷新可继续种植。' : '进度会同步到家长账号。');
  const [conflict, setConflict] = useState('');
  const [offline, setOffline] = useState(readOnly);
  const [usage, setUsage] = useState({ dailySeconds: 0, limitSeconds: profile.dailyLimitMinutes * 60 });

  useEffect(() => {
    if (!holder.current || gameContext.game) return;
    saveSystem.useProfile(profile.id);
    saveSystem.save(state);
    gameContext.bootWith(state);
    gameContext.store.readOnly = readOnly;

    if (!readOnly) {
      syncRef.current = startActionSync(
        gameContext.store,
        revision,
        () => setStatus('已同步到家长账号。'),
        (message) => {
          gameContext.store.readOnly = true;
          setConflict(message || '存档已在另一台设备更新。');
        },
        (message) => {
          gameContext.store.readOnly = true;
          setOffline(true);
          setStatus(message);
        },
      );
    }

    const game = bootGame(holder.current);
    game.events.once('ready', () => {
      setStatus(readOnly ? '离线只读：只能查看已缓存内容。' : '进度会同步到家长账号。');
    });

    const heartbeat = window.setInterval(() => {
      if (document.hidden || readOnly) return;
      void apiClient.heartbeat(30).then(setUsage).catch(() => undefined);
    }, 30_000);

    const onHide = () => {
      if (leaving.current) return;
      gameContext.flushPlayTime();
      gameContext.store?.persist();
    };
    window.addEventListener('beforeunload', onHide);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      window.clearInterval(heartbeat);
      window.removeEventListener('beforeunload', onHide);
      document.removeEventListener('visibilitychange', onHide);
      if (!leaving.current) onHide();
      syncRef.current?.stop();
      syncRef.current = null;
      game.destroy(true);
      gameContext.game = undefined;
    };
  }, []);

  const logOut = async () => {
    leaving.current = true;
    syncRef.current?.stop();
    await apiClient.logoutStudent().catch(() => undefined);
    saveSystem.clearProfileCache(profile.id);
    saveSystem.clearOfflineProfile();
    onExit();
  };

  const ratio = usage.limitSeconds > 0 ? usage.dailySeconds / usage.limitSeconds : 0;
  return (
    <div className="shell">
      <header className="bar game-bar">
        <div className="student-chip">
          <span aria-hidden="true">{avatarEmoji(profile.avatar)}</span>
          <div><strong>{profile.displayName}</strong><small>{profile.grade} 年级</small></div>
        </div>
        <span className={`status ${offline || conflict ? 'warn' : ''}`}>{status}</span>
        <button className="small-button" onClick={() => void logOut()}>退出</button>
      </header>
      {conflict ? (
        <div className="notice error" role="alert">
          <span>{conflict}</span>
          <button onClick={() => window.location.reload()}>刷新云端存档</button>
        </div>
      ) : null}
      {offline && !conflict ? (
        <div className="notice">
          <span>
            当前离线，只能查看缓存内容；不会排队写入，也不会覆盖云端存档。
            {offlineReason ? `（${offlineReason}）` : ''}
          </span>
          <button className="small-button" onClick={() => window.location.reload()}>重新连接</button>
        </div>
      ) : null}
      {ratio >= 0.8 ? (
        <div className={`notice ${ratio >= 1 ? 'error' : 'warn'}`}>
          今日已学习 {Math.round(usage.dailySeconds / 60)} 分钟
          {ratio >= 1 ? '，已超过家长设置的时长。' : `，接近 ${profile.dailyLimitMinutes} 分钟上限。`}
        </div>
      ) : null}
      <main className="stage">
        <div id="game-container" ref={holder} />
      </main>
      <AnswerInputBar />
    </div>
  );
}

function DriverGame(): JSX.Element {
  const holder = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState('正在打开农场…');

  useEffect(() => {
    if (!holder.current || gameContext.game) return;
    saveSystem.useLocalSlot();
    gameContext.boot();
    const game = bootGame(holder.current);
    game.events.once('ready', () => {
      if (DRIVER === 'screenshot') {
        setStatus('正在画截图…');
        void runScreenshot(game);
      } else if (DRIVER === 'selftest') {
        setStatus('正在自检…');
        void runSelfTest(game);
      }
    });
    return () => {
      game.destroy(true);
      gameContext.game = undefined;
    };
  }, []);

  return (
    <div className="shell">
      <header className="bar">
        <h1>小小学科农场</h1>
        <p className="tag">A 阶段 · 种下知识点，每天浇水复习，成熟了收获</p>
        <p className="status">{status}</p>
      </header>
      <main className="stage"><div id="game-container" ref={holder} /></main>
      <AnswerInputBar />
    </div>
  );
}
