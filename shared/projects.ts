import type { ProjectDefinition } from './contracts.ts';

export const COMPREHENSIVE_PROJECTS: ProjectDefinition[] = [
  {
    id: 'weather-record',
    title: '天气记录员',
    subtitle: '用数学测量 + 科学观察，记录一周的天气。',
    subjects: ['math', 'science'],
    passCount: 4,
    rewardPoints: 40,
    badgeId: 'badge-weather',
    badgeName: '天气观察徽章',
    decorId: 'decor-rain-gauge',
    steps: [
      { subject: 'science', prompt: '测量气温用 ___（填：温度计 / 雨量器）', answer: '温度计', tip: '温度对应温度计。' },
      { subject: 'math', prompt: '周一 18°C，周二 22°C，升高了多少°C？', answer: '4' },
      { subject: 'science', prompt: '测量一段时间内的降雨量用 ___', answer: '雨量器' },
      { subject: 'math', prompt: '三天雨量是 8mm、0mm、12mm，一共多少 mm？', answer: '20' },
      { subject: 'science', prompt: '水从液态变成气态，这个过程叫 ___', answer: '蒸发', accepts: ['汽化'] },
    ],
  },
  {
    id: 'story-quantities',
    title: '故事里的数量',
    subtitle: '读英语小故事，再用数学把数量算清楚。',
    subjects: ['math', 'english'],
    passCount: 4,
    rewardPoints: 40,
    badgeId: 'badge-story',
    badgeName: '故事计量徽章',
    decorId: 'decor-story-sign',
    steps: [
      { subject: 'english', prompt: 'one book → three ___（写完整单词）', answer: 'books' },
      { subject: 'math', prompt: '3 本书，每本 4 页，一共多少页？', answer: '12' },
      { subject: 'english', prompt: 'The cat is ___ the box.（在里面）', answer: 'in' },
      { subject: 'math', prompt: '一本书读了 12 页，还剩 8 页，一共多少页？', answer: '20' },
      { subject: 'english', prompt: 'five + three = ___（写英文单词）', answer: 'eight' },
    ],
  },
];

export const PROJECT_BY_ID = Object.fromEntries(COMPREHENSIVE_PROJECTS.map((p) => [p.id, p]));
