import Phaser from 'phaser';

/** Chinese-first stack: the game ships no font files, so it uses whatever the device has. */
export const FONT = '"Noto Sans SC","Source Han Sans SC","PingFang SC","Microsoft YaHei","WenQuanYi Zen Hei",sans-serif';

export const C = {
  grass: 0x8cc86f,
  grassDark: 0x74b45c,
  grassLight: 0x9ed684,
  soil: 0x8f5f42,
  soilDark: 0x6f4830,
  soilEdge: 0x5c3c28,
  cream: 0xfff8e9,
  creamEdge: 0xe6cda6,
  ink: 0x4a3b2a,
  inkSoft: 0x7b6a55,
  green: 0x4f9d5a,
  greenDark: 0x3a7a44,
  gold: 0xf2c14e,
  goldDark: 0xd9a326,
  water: 0x5bc0eb,
  waterDark: 0x2f9ed0,
  bug: 0x8fbf3f,
  bugDark: 0x5f8a22,
  petal: 0xf27b8f,
  petalDark: 0xd9607a,
  brown: 0x9c6b45,
  shadow: 0x000000,
} as const;

export const HEX = (n: number): string => `#${n.toString(16).padStart(6, '0')}`;

export function label(
  scene: Phaser.Scene,
  x: number,
  y: number,
  text: string,
  size = 18,
  color: number = C.ink,
  extra: Partial<Phaser.Types.GameObjects.Text.TextStyle> = {},
): Phaser.GameObjects.Text {
  return scene.add.text(x, y, text, {
    fontFamily: FONT,
    fontSize: `${size}px`,
    color: HEX(color),
    ...extra,
  });
}

export interface Button {
  container: Phaser.GameObjects.Container;
  bg: Phaser.GameObjects.Graphics;
  label: Phaser.GameObjects.Text;
  setEnabled(on: boolean): void;
  setText(s: string): void;
}

/** A rounded button drawn with graphics (no image assets), keyboard focusable by the caller. */
export function makeButton(
  scene: Phaser.Scene,
  x: number,
  y: number,
  w: number,
  h: number,
  text: string,
  onClick: () => void,
  opts: { fill?: number; textColor?: number; fontSize?: number; radius?: number } = {},
): Button {
  const fill = opts.fill ?? C.cream;
  const radius = opts.radius ?? 12;
  const bg = scene.add.graphics();
  const draw = (state: 'normal' | 'hover' | 'enabled' | 'disabled') => {
    bg.clear();
    const f = state === 'disabled' ? 0xe8e0d2 : state === 'hover' ? 0xfffdf5 : fill;
    bg.fillStyle(f, 1);
    bg.fillRoundedRect(-w / 2, -h / 2, w, h, radius);
    bg.lineStyle(2, state === 'hover' ? C.green : C.creamEdge, 1);
    bg.strokeRoundedRect(-w / 2, -h / 2, w, h, radius);
  };
  draw('normal');
  const t = label(scene, 0, 0, text, opts.fontSize ?? 18, opts.textColor ?? C.ink, { align: 'center' }).setOrigin(0.5);
  const container = scene.add.container(x, y, [bg, t]);
  container.setSize(w, h);
  container.setInteractive({ useHandCursor: true });
  let enabled = true;
  container.on('pointerover', () => draw(enabled ? 'hover' : 'disabled'));
  container.on('pointerout', () => draw(enabled ? 'normal' : 'disabled'));
  container.on('pointerdown', () => {
    if (enabled) onClick();
  });
  return {
    container,
    bg,
    label: t,
    setEnabled(on: boolean) {
      enabled = on;
      draw(on ? 'normal' : 'disabled');
      t.setColor(HEX(on ? (opts.textColor ?? C.ink) : 0xa89a86));
      container.input!.cursor = on ? 'pointer' : 'default';
    },
    setText(s: string) {
      t.setText(s);
    },
  };
}

/** A soft dim layer behind an overlay scene. */
export function dimBackdrop(scene: Phaser.Scene): Phaser.GameObjects.Rectangle {
  return scene.add.rectangle(400, 300, 800, 600, 0x2a2118, 0.45).setOrigin(0.5);
}

/** The cream panel every overlay sits in. */
export function panel(scene: Phaser.Scene, x: number, y: number, w: number, h: number, fill: number = C.cream): Phaser.GameObjects.Graphics {
  const g = scene.add.graphics();
  g.fillStyle(0x000000, 0.18);
  g.fillRoundedRect(x + 6, y + 8, w, h, 22);
  g.fillStyle(fill, 1);
  g.fillRoundedRect(x, y, w, h, 22);
  g.lineStyle(3, C.creamEdge, 1);
  g.strokeRoundedRect(x, y, w, h, 22);
  return g;
}
