/**
 * gameContext is the small wiring layer between scenes: one FarmStore, one Phaser game, and
 * a log of what happened (used by --self-test to report in the student's words).
 * It holds no rules: rules live in systems/.
 */
import type Phaser from 'phaser';
import { FarmStore } from '../systems/FarmStore';
import { defaultSave, saveSystem } from '../systems/SaveSystem';

export type OverlayId = 'seedbag' | 'shop' | 'album' | 'help' | 'intro' | 'subjects' | 'comprehensive' | 'readiness' | 'project';

export interface ReviewRequest {
  plotIndex: number;
  kind: 'water' | 'correction';
  /** Which variant to show, chosen by the caller so the flow is reproducible. */
  variantIndex?: number;
}

export interface HarvestRequest {
  plotIndex: number;
}

class GameContext {
  store!: FarmStore;
  game?: Phaser.Game;
  /** True while a scripted driver is playing, so the UI can keep its hands off. */
  driven = false;
  readonly log: { t: string; message: string }[] = [];
  private scenes: Record<string, unknown> = {};
  private playMs = 0;

  boot(data = saveSystem.load()): void {
    this.store = new FarmStore(data);
  }

  bootFresh(): void {
    saveSystem.clear();
    this.store = new FarmStore(defaultSave());
  }

  /** Use a save built by a driver (--self-test) without touching localStorage. */
  bootWith(data: unknown): void {
    this.store = new FarmStore(data as never);
  }

  onScene(name: string, scene: unknown): void {
    this.scenes[name] = scene;
  }
  offScene(name: string): void {
    delete this.scenes[name];
  }
  scene<T>(name: string): T | undefined {
    if (this.scenes[name]) return this.scenes[name] as T;
    const fromGame = this.game?.scene?.getScene(name) as T | null | undefined;
    return fromGame ?? undefined;
  }

  record(kind: string, message: string): void {
    this.log.push({ t: kind, message });
    if (this.log.length > 400) this.log.shift();
  }

  tickPlayTime(deltaMs: number): void {
    this.playMs += deltaMs;
    if (this.playMs >= 5000) {
      const seconds = this.playMs / 1000;
      this.playMs = 0;
      this.store.addPlayTime(seconds);
    }
  }

  flushPlayTime(): void {
    if (this.playMs > 0) {
      this.store.addPlayTime(this.playMs / 1000);
      this.playMs = 0;
    }
  }

  // --- overlay routing (scenes ask the context, not each other) ----------------
  /** Put a scene on top and pause the farm, so the farmer can't walk behind a quiz. */
  private putOnTop(key: string, data: object): void {
    const mgr = this.game?.scene;
    if (!mgr) return;
    if ((mgr.getScene('Farm') as Phaser.Scene | null)?.scene.isActive()) mgr.pause('Farm');
    mgr.start(key, data);
    mgr.bringToTop(key);
  }

  openReview(plotIndex: number, kind: 'water' | 'correction' = 'water'): void {
    this.putOnTop('Review', { plotIndex, kind } satisfies ReviewRequest);
  }

  openHarvest(plotIndex: number): void {
    this.putOnTop('Harvest', { plotIndex } satisfies HarvestRequest);
  }

  openOverlay(id: OverlayId, data: Record<string, unknown> = {}): void {
    this.putOnTop('Overlay', { id, ...data });
  }

  /** Close whatever is on top and put the farm back in front (the farm's own state is kept). */
  backToFarm(): void {
    const mgr = this.game?.scene;
    if (!mgr) return;
    for (const s of mgr.getScenes(true) as Phaser.Scene[]) {
      if (s.scene.key !== 'Farm') mgr.stop(s.scene.key);
    }
    const farm = mgr.getScene('Farm') as Phaser.Scene | null;
    if (!farm) return;
    if (farm.scene.isPaused()) mgr.resume('Farm');
    else if (!farm.scene.isActive()) mgr.start('Farm');
    mgr.bringToTop('Farm');
  }
}

export const gameContext = new GameContext();
