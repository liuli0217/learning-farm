import Phaser from 'phaser';
import { C } from '../ui/theme';
import { SUBJECTS, type SubjectInfo } from '../data/subjects';

/**
 * BootScene draws every picture in the game with code (Graphics → texture), so the build
 * carries no image files and nothing is fetched from the network.
 */
export class BootScene extends Phaser.Scene {
  constructor() {
    super('Boot');
  }

  create(): void {
    // One plot and one crop set per subject, baked from that subject's palette, so a farm
    // is a different colour without a second set of art (design doc §6.2).
    for (const info of SUBJECTS) {
      this.makePlot(info);
      this.makeCrops(info);
    }
    this.makeIcons();
    this.makeFarmer();
    this.makeGlow();
    this.scene.start('Farm');
  }

  private g(): Phaser.GameObjects.Graphics {
    return this.add.graphics();
  }

  private makePlot(info: SubjectInfo): void {
    const w = 168;
    const h = 118;
    const g = this.g();
    g.fillStyle(info.soilEdge, 1);
    g.fillRoundedRect(0, 0, w, h, 16);
    g.fillStyle(info.soil, 1);
    g.fillRoundedRect(4, 4, w - 8, h - 8, 13);
    // Furrows: the tilled rows a seed goes into.
    g.fillStyle(info.soilDark, 0.55);
    for (let i = 0; i < 4; i++) {
      g.fillRoundedRect(16, 18 + i * 24, w - 32, 10, 5);
    }
    g.fillStyle(info.soilEdge, 0.18);
    g.fillRoundedRect(4, 4, w - 8, 10, 6);
    g.generateTexture(`plot_${info.id}`, w, h);
    g.destroy();
  }

  /** Same crop shapes for every subject; stem and flower take that subject's colours. */
  private makeCrops(info: SubjectInfo): void {
    // Each crop texture is 72×84 with its base at the bottom, so it sits on the soil.
    const base = (g: Phaser.GameObjects.Graphics) => {
      g.fillStyle(0x000000, 0.12);
      g.fillEllipse(36, 78, 44, 12);
      g.fillStyle(info.soilDark, 1);
      g.fillEllipse(36, 74, 34, 14);
    };

    // seed: a mound with one seed poking out
    {
      const g = this.g();
      base(g);
      g.fillStyle(0x6b4a2f, 1);
      g.fillEllipse(36, 70, 18, 10);
      g.fillStyle(0xd8b98a, 1);
      g.fillEllipse(36, 64, 10, 12);
      g.fillStyle(0xb08a5c, 1);
      g.fillEllipse(36, 63, 3, 6);
      g.generateTexture(`crop_seed_${info.id}`, 72, 84);
      g.destroy();
    }

    // sprout: stem and two leaves
    {
      const g = this.g();
      base(g);
      g.lineStyle(5, info.leaf, 1);
      g.beginPath();
      g.moveTo(36, 72);
      g.lineTo(36, 40);
      g.strokePath();
      g.fillStyle(info.leaf, 1);
      g.fillEllipse(24, 44, 24, 13);
      g.fillEllipse(48, 40, 24, 13);
      g.fillStyle(info.groundLight, 1);
      g.fillEllipse(24, 42, 12, 6);
      g.generateTexture(`crop_sprout_${info.id}`, 72, 84);
      g.destroy();
    }

    // bud: taller stem, leaves and a closed bud
    {
      const g = this.g();
      base(g);
      g.lineStyle(5, info.leafDark, 1);
      g.beginPath();
      g.moveTo(36, 72);
      g.lineTo(36, 22);
      g.strokePath();
      g.fillStyle(info.leaf, 1);
      g.fillEllipse(22, 50, 26, 14);
      g.fillEllipse(50, 44, 26, 14);
      g.fillStyle(info.leafDark, 1);
      g.fillEllipse(36, 22, 22, 30);
      g.fillStyle(info.petal, 1);
      g.fillEllipse(36, 20, 14, 22);
      g.fillStyle(0xffffff, 0.35);
      g.fillEllipse(33, 16, 5, 9);
      g.generateTexture(`crop_bud_${info.id}`, 72, 84);
      g.destroy();
    }

    // ripe: the harvest flower (the "分数花")
    {
      const g = this.g();
      base(g);
      g.lineStyle(6, info.leafDark, 1);
      g.beginPath();
      g.moveTo(36, 72);
      g.lineTo(36, 24);
      g.strokePath();
      g.fillStyle(info.leaf, 1);
      g.fillEllipse(18, 54, 28, 15);
      g.fillEllipse(54, 46, 28, 15);
      // petals
      for (let i = 0; i < 8; i++) {
        const a = (Math.PI * 2 * i) / 8;
        g.fillStyle(i % 2 === 0 ? info.petal : info.petalDark, 1);
        g.fillEllipse(36 + Math.cos(a) * 15, 22 + Math.sin(a) * 15, 16, 16);
      }
      g.fillStyle(C.gold, 1);
      g.fillCircle(36, 22, 10);
      g.fillStyle(C.goldDark, 1);
      g.fillCircle(36, 22, 5);
      g.generateTexture(`crop_ripe_${info.id}`, 72, 84);
      g.destroy();
    }
  }

  private makeIcons(): void {
    // water droplet
    {
      const g = this.g();
      g.fillStyle(C.waterDark, 1);
      g.fillCircle(16, 24, 12);
      g.fillTriangle(16, 2, 4, 20, 28, 20);
      g.fillStyle(C.water, 1);
      g.fillCircle(16, 24, 9.5);
      g.fillTriangle(16, 6, 7, 20, 25, 20);
      g.fillStyle(0xffffff, 0.75);
      g.fillEllipse(12, 22, 5, 7);
      g.generateTexture('drop', 32, 38);
      g.destroy();
    }
    // bug
    {
      const g = this.g();
      g.lineStyle(2.5, C.bugDark, 1);
      for (const [x1, y1, x2, y2] of [
        [12, 8, 4, 2],
        [12, 14, 2, 14],
        [12, 20, 4, 26],
        [26, 8, 34, 2],
        [26, 14, 36, 14],
        [26, 20, 34, 26],
      ]) {
        g.beginPath();
        g.moveTo(x1, y1);
        g.lineTo(x2, y2);
        g.strokePath();
      }
      g.fillStyle(C.bugDark, 1);
      g.fillEllipse(19, 15, 26, 20);
      g.fillStyle(C.bug, 1);
      g.fillEllipse(20, 14, 22, 16);
      g.fillStyle(C.bugDark, 1);
      g.fillCircle(10, 13, 5.5);
      g.fillStyle(0x222222, 1);
      g.fillCircle(8.5, 12, 2);
      g.lineStyle(2, C.bugDark, 1);
      g.beginPath();
      g.moveTo(31, 13);
      g.lineTo(36, 6);
      g.strokePath();
      g.generateTexture('bug', 40, 30);
      g.destroy();
    }
    // coin
    {
      const g = this.g();
      g.fillStyle(C.goldDark, 1);
      g.fillCircle(14, 14, 12);
      g.fillStyle(C.gold, 1);
      g.fillCircle(14, 13, 10);
      g.fillStyle(0xffffff, 0.45);
      g.fillCircle(10, 9, 3.5);
      g.generateTexture('coin', 28, 28);
      g.destroy();
    }
    // seed bag
    {
      const g = this.g();
      g.fillStyle(0x8a6a4a, 1);
      g.fillRoundedRect(3, 8, 22, 17, 6);
      g.fillStyle(0xb99570, 1);
      g.fillRoundedRect(5, 10, 18, 13, 5);
      g.fillStyle(0x6b4a2f, 1);
      g.fillRoundedRect(8, 3, 12, 7, 3);
      g.fillStyle(C.green, 1);
      g.fillEllipse(15, 15, 9, 6);
      g.generateTexture('seedbag', 28, 28);
      g.destroy();
    }
  }

  private makeFarmer(): void {
    const g = this.g();
    // shadow
    g.fillStyle(0x000000, 0.16);
    g.fillEllipse(24, 60, 34, 10);
    // boots
    g.fillStyle(0x5b4630, 1);
    g.fillRoundedRect(13, 50, 10, 9, 3);
    g.fillRoundedRect(26, 50, 10, 9, 3);
    // overalls
    g.fillStyle(0x4b7bec, 1);
    g.fillRoundedRect(13, 30, 22, 22, 6);
    g.fillStyle(0x3f68cf, 1);
    g.fillRoundedRect(13, 30, 22, 6, 3);
    // shirt + arms
    g.fillStyle(0xfff1d6, 1);
    g.fillRoundedRect(12, 24, 24, 10, 5);
    g.fillStyle(0xf6c79c, 1);
    g.fillRoundedRect(8, 28, 5, 13, 2.5);
    g.fillRoundedRect(35, 28, 5, 13, 2.5);
    // bandana
    g.fillStyle(0xe8695e, 1);
    g.fillRoundedRect(15, 21, 18, 5, 2.5);
    // head
    g.fillStyle(0xf6c79c, 1);
    g.fillCircle(24, 15, 10);
    // eyes
    g.fillStyle(0x3a2c1e, 1);
    g.fillCircle(20.5, 15, 1.8);
    g.fillCircle(27.5, 15, 1.8);
    // smile
    g.lineStyle(1.8, 0x3a2c1e, 1);
    g.beginPath();
    g.arc(24, 17.5, 3.6, 0.25 * Math.PI, 0.75 * Math.PI, false);
    g.strokePath();
    // straw hat
    g.fillStyle(0xe8c07a, 1);
    g.fillEllipse(24, 8, 34, 9);
    g.fillStyle(0xd8ab5f, 1);
    g.fillEllipse(24, 5, 18, 11);
    g.fillStyle(0xc79545, 1);
    g.fillRoundedRect(15, 8, 18, 3, 1.5);
    g.generateTexture('farmer', 48, 64);
    g.destroy();
  }

  private makeGlow(): void {
    // A soft white blob used for the droplet halo and hover rings.
    const g = this.g();
    g.fillStyle(0xffffff, 0.55);
    g.fillCircle(32, 32, 30);
    g.fillStyle(0xffffff, 0.9);
    g.fillCircle(32, 32, 22);
    g.generateTexture('glow', 64, 64);
    g.destroy();
  }
}
