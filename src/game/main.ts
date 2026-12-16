import Phaser from 'phaser';
import { BootScene } from '../scenes/BootScene';
import { FarmScene } from '../scenes/FarmScene';
import { ReviewScene } from '../scenes/ReviewScene';
import { HarvestScene } from '../scenes/HarvestScene';
import { OverlayScene } from '../scenes/OverlayScene';
import { gameContext } from './context';
import { RULES } from '../systems/rules';

/**
 * main.ts boots the game into #game-container. Phaser 3 with the Canvas renderer: it needs
 * no GPU, so the same picture is produced on a phone and inside a headless browser.
 * Scale.FIT + CENTER_BOTH is the request's §四.6 setting, so one 800×600 layout serves
 * phones and desktops.
 */
export function bootGame(container: HTMLElement): Phaser.Game {
  const game = new Phaser.Game({
    type: Phaser.CANVAS,
    parent: container,
    width: RULES.worldWidth,
    height: RULES.worldHeight,
    backgroundColor: '#8cc86f',
    scale: {
      mode: Phaser.Scale.FIT,
      autoCenter: Phaser.Scale.CENTER_BOTH,
      parent: container,
      width: RULES.worldWidth,
      height: RULES.worldHeight,
    },
    render: { antialias: true, pixelArt: false, roundPixels: false },
    scene: [BootScene, FarmScene, ReviewScene, HarvestScene, OverlayScene],
    banner: false,
    audio: { noAudio: true },
    input: { activePointers: 2 },
  });
  gameContext.game = game;
  return game;
}

export { gameContext };
