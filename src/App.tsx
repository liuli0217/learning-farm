import { useEffect, useRef, useState } from 'react';
import { bootGame, gameContext } from './game/main';
import { saveSystem } from './systems/SaveSystem';
import { runScreenshot, runSelfTest } from './game/driver';
import './app.css';

/** The page: a title bar, the game canvas, and a one-line status for the driver. */
export default function App(): JSX.Element {
  const holder = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState('正在打开农场…');

  useEffect(() => {
    if (!holder.current || gameContext.game) return;
    gameContext.boot();
    const game = bootGame(holder.current);

    game.events.once('ready', () => {
      const params = new URLSearchParams(window.location.search);
      const driver = params.get('driver');
      if (driver === 'screenshot') {
        setStatus('正在画截图…');
        void runScreenshot(game);
      } else if (driver === 'selftest') {
        setStatus('正在自检…');
        void runSelfTest(game);
      } else {
        setStatus(saveSystem.persistent ? '进度会自动保存在这台设备上。' : '这个浏览器不让保存，本次进度不会保存。');
      }
    });

    const onHide = () => {
      gameContext.flushPlayTime();
      gameContext.store?.persist();
    };
    window.addEventListener('beforeunload', onHide);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) onHide();
    });
    return () => {
      window.removeEventListener('beforeunload', onHide);
    };
  }, []);

  return (
    <div className="shell">
      <header className="bar">
        <h1>小小学科农场</h1>
        <p className="tag">A 阶段 · 种下知识点，每天浇水复习，成熟了收获</p>
        <p className="status">{status}</p>
      </header>
      <main className="stage">
        <div id="game-container" ref={holder} />
      </main>
      <footer className="foot">
        <span>放在浏览器里就能玩：没有账号，没有联网，进度只在这台设备上。</span>
      </footer>
    </div>
  );
}
