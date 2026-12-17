/**
 * The subjects a student can keep a farm for (design doc §3.3, §6.2).
 *
 * Each subject gets its own palette — sky, ground, soil, flower and accent — so a farm is
 * recognisable at a glance, with no second set of art (design doc §6.2: "不重做整套游戏").
 * FarmScene paints the field from these, and BootScene bakes one plot and one crop set per
 * subject from them.
 */
import type { Subject } from '../systems/types';

export interface SubjectInfo {
  id: Subject;
  name: string;
  /** The farm's own name, shown in the selector and the HUD. */
  farmName: string;
  /**
   * Hues are far apart on purpose: cool indigo (maths), warm amber (English), sea green
   * (science). The ground is the largest area on screen, so it carries the difference.
   */
  /** Band above the fence. */
  sky: number;
  /** The field itself. */
  ground: number;
  groundDark: number;
  groundLight: number;
  /** The plots' tilled soil. */
  soil: number;
  soilDark: number;
  soilEdge: number;
  /** The harvest flower. */
  petal: number;
  petalDark: number;
  /** Stem and leaves. */
  leaf: number;
  leafDark: number;
  /** The subject's UI accent (badge, picker title). */
  accent: number;
  /** One landmark decoration, drawn with graphics. */
  landmark: string;
  /** What a knowledge point of this subject looks like on a card. */
  flavour: string;
}

export const SUBJECTS: SubjectInfo[] = [
  {
    id: 'math',
    name: '数学',
    farmName: '数学农场',
    sky: 0xc7d2f2,
    ground: 0x8d9ede,
    groundDark: 0x7383c2,
    groundLight: 0xa9b8ee,
    soil: 0x6c6a9e,
    soilDark: 0x4f4d80,
    soilEdge: 0x3b3963,
    petal: 0x9f8bf0,
    petalDark: 0x7f6bd6,
    leaf: 0x5f7a86,
    leafDark: 0x46606b,
    accent: 0x3f4a94,
    landmark: '几何花坛',
    flavour: '几何晶体花、数字果实',
  },
  {
    id: 'english',
    name: '英语',
    farmName: '英语农场',
    sky: 0xffe6b8,
    ground: 0xd9b466,
    groundDark: 0xbf9950,
    groundLight: 0xefd18c,
    soil: 0xa87a45,
    soilDark: 0x855c30,
    soilEdge: 0x63431f,
    petal: 0xf49a3c,
    petalDark: 0xd47b22,
    leaf: 0x7f9c4a,
    leafDark: 0x5f7a30,
    accent: 0x9a5f14,
    landmark: '字母积木',
    flavour: '字母花、单词藤',
  },
  {
    id: 'science',
    name: '科学',
    farmName: '科学农场',
    sky: 0xc4ecdf,
    ground: 0x5fb598,
    groundDark: 0x499a7f,
    groundLight: 0x83cfb2,
    soil: 0x4f8a7e,
    soilDark: 0x396a60,
    soilEdge: 0x284e47,
    petal: 0x36c9a1,
    petalDark: 0x1fa87f,
    leaf: 0x3f8f6a,
    leafDark: 0x2c6f51,
    accent: 0x1d6f60,
    landmark: '培养皿圆坛',
    flavour: '发光蘑菇、行星果',
  },
];

export const SUBJECT_BY_ID: Record<string, SubjectInfo> = Object.fromEntries(SUBJECTS.map((s) => [s.id, s]));

export function subjectName(id: string): string {
  return SUBJECT_BY_ID[id]?.name ?? id;
}

/** The palette for a subject, falling back to the first so a bad id can never paint nothing. */
export function subjectInfo(id: string): SubjectInfo {
  return SUBJECT_BY_ID[id] ?? SUBJECTS[0];
}
