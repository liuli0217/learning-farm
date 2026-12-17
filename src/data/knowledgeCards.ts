import type { KnowledgeCard } from '../systems/types';
import { ENGLISH_CARDS, SCIENCE_CARDS } from './knowledgeCardsExtra';

/**
 * The question bank, bundled as data (request §四.4): one small unit of grade-4 maths,
 * 14 knowledge points with 4 variants each (56 questions), so a student meets a new
 * wording each time instead of memorising one answer.
 *
 * The English and science banks live in knowledgeCardsExtra.ts; all three are one list here,
 * because a subject farm can only sow knowledge points of its own subject (§3.1 rule 5).
 */
export const MATH_CARDS: KnowledgeCard[] = [
  {
    id: 'math-fraction-add-001',
    subject: 'math',
    topic: '同分母分数加法',
    idea: '分母一样时，分母不动，只把分子加起来。',
    example: '1/5 + 2/5：分母都是 5，分子 1 + 2 = 3，所以是 3/5。',
    difficulty: 2,
    variants: [
      { question: '1/5 + 2/5 = ?', answer: '3/5', accepts: ['0.6'], tip: '分母不变，分子相加。' },
      { question: '2/7 + 3/7 = ?', answer: '5/7', tip: '分母不变，分子相加。' },
      { question: '1/4 + 2/4 = ?', answer: '3/4', accepts: ['0.75'], tip: '分母不变，分子相加。' },
      { question: '3/8 + 4/8 = ?', answer: '7/8', tip: '分母不变，分子相加。' },
    ],
  },
  {
    id: 'math-fraction-sub-001',
    subject: 'math',
    topic: '同分母分数减法',
    idea: '分母一样时，分母不动，分子相减。',
    example: '5/6 − 2/6：分母都是 6，分子 5 − 2 = 3，所以是 3/6。',
    difficulty: 2,
    variants: [
      { question: '5/6 − 2/6 = ?', answer: '3/6', accepts: ['1/2', '0.5'], tip: '分母不变，分子相减。' },
      { question: '4/5 − 1/5 = ?', answer: '3/5', accepts: ['0.6'], tip: '分母不变，分子相减。' },
      { question: '7/9 − 4/9 = ?', answer: '3/9', accepts: ['1/3'], tip: '分母不变，分子相减。' },
      { question: '5/8 − 3/8 = ?', answer: '2/8', accepts: ['1/4', '0.25'], tip: '分母不变，分子相减。' },
    ],
  },
  {
    id: 'math-fraction-decimal-001',
    subject: 'math',
    topic: '分数化小数',
    idea: '分子除以分母，就得到小数。',
    example: '1/4 = 1 ÷ 4 = 0.25。',
    difficulty: 3,
    variants: [
      { question: '1/4 写成小数 = ?', answer: '0.25', accepts: ['.25'], tip: '1 ÷ 4。' },
      { question: '3/4 写成小数 = ?', answer: '0.75', tip: '3 ÷ 4。' },
      { question: '1/2 写成小数 = ?', answer: '0.5', accepts: ['.5'], tip: '1 ÷ 2。' },
      { question: '3/5 写成小数 = ?', answer: '0.6', accepts: ['.6'], tip: '3 ÷ 5。' },
    ],
  },
  {
    id: 'math-mul-2x1-001',
    subject: 'math',
    topic: '两位数乘一位数',
    idea: '把两位数拆成整十和几，分别乘，再加起来。',
    example: '23 × 4：20 × 4 = 80，3 × 4 = 12，80 + 12 = 92。',
    difficulty: 2,
    variants: [
      { question: '23 × 4 = ?', answer: '92', tip: '20 × 4 再加 3 × 4。' },
      { question: '34 × 3 = ?', answer: '102', tip: '30 × 3 再加 4 × 3。' },
      { question: '52 × 6 = ?', answer: '312', tip: '50 × 6 再加 2 × 6。' },
      { question: '18 × 7 = ?', answer: '126', tip: '10 × 7 再加 8 × 7。' },
    ],
  },
  {
    id: 'math-mul-3x1-001',
    subject: 'math',
    topic: '三位数乘一位数',
    idea: '从个位乘起，哪一位满几十就向前一位进几。',
    example: '214 × 3：4 × 3 = 12 写 2 进 1，1 × 3 + 1 = 4，2 × 3 = 6，所以 642。',
    difficulty: 3,
    variants: [
      { question: '214 × 3 = ?', answer: '642', tip: '从个位乘起，记得进位。' },
      { question: '132 × 4 = ?', answer: '528', tip: '从个位乘起，记得进位。' },
      { question: '305 × 2 = ?', answer: '610', tip: '十位是 0，也要写下来。' },
      { question: '126 × 5 = ?', answer: '630', tip: '从个位乘起，记得进位。' },
    ],
  },
  {
    id: 'math-div-2x1-001',
    subject: 'math',
    topic: '两位数除以一位数',
    idea: '从十位开始分，十位分不完就和个位一起分。',
    example: '84 ÷ 4：8 ÷ 4 = 2 写在十位，4 ÷ 4 = 1 写在个位，所以 21。',
    difficulty: 2,
    variants: [
      { question: '84 ÷ 4 = ?', answer: '21', tip: '先分十位，再分个位。' },
      { question: '96 ÷ 3 = ?', answer: '32', tip: '先分十位，再分个位。' },
      { question: '75 ÷ 5 = ?', answer: '15', tip: '先分十位，再分个位。' },
      { question: '98 ÷ 7 = ?', answer: '14', tip: '先分十位，再分个位。' },
    ],
  },
  {
    id: 'math-perimeter-001',
    subject: 'math',
    topic: '长方形的周长',
    idea: '长方形周长 =（长 + 宽）× 2。',
    example: '长 6 米、宽 4 米：（6 + 4）× 2 = 20 米。',
    difficulty: 2,
    variants: [
      { question: '长 6 米、宽 4 米的长方形，周长是多少米？', answer: '20', tip: '（长 + 宽）× 2，只填数字。' },
      { question: '长 8 米、宽 3 米的长方形，周长是多少米？', answer: '22', tip: '（长 + 宽）× 2，只填数字。' },
      { question: '长 5 厘米、宽 5 厘米的正方形，周长是多少厘米？', answer: '20', tip: '正方形周长 = 边长 × 4。' },
      { question: '长 10 米、宽 7 米的长方形，周长是多少米？', answer: '34', tip: '（长 + 宽）× 2，只填数字。' },
    ],
  },
  {
    id: 'math-area-001',
    subject: 'math',
    topic: '长方形的面积',
    idea: '长方形面积 = 长 × 宽。',
    example: '长 7 米、宽 5 米：7 × 5 = 35 平方米。',
    difficulty: 2,
    variants: [
      { question: '长 7 米、宽 5 米的长方形，面积是多少平方米？', answer: '35', tip: '长 × 宽，只填数字。' },
      { question: '长 9 米、宽 4 米的长方形，面积是多少平方米？', answer: '36', tip: '长 × 宽，只填数字。' },
      { question: '边长 6 厘米的正方形，面积是多少平方厘米？', answer: '36', tip: '边长 × 边长。' },
      { question: '长 8 米、宽 6 米的长方形，面积是多少平方米？', answer: '48', tip: '长 × 宽，只填数字。' },
    ],
  },
  {
    id: 'math-unit-len-001',
    subject: 'math',
    topic: '米和厘米',
    idea: '1 米 = 100 厘米，米换厘米乘 100。',
    example: '3 米 = 3 × 100 = 300 厘米。',
    difficulty: 1,
    variants: [
      { question: '3 米 = ? 厘米', answer: '300', tip: '1 米 = 100 厘米。' },
      { question: '5 米 = ? 厘米', answer: '500', tip: '1 米 = 100 厘米。' },
      { question: '250 厘米 = ? 米', answer: '2.5', accepts: ['2米50厘米'], tip: '除以 100 就是米。' },
      { question: '7 米 20 厘米 = ? 厘米', answer: '720', tip: '7 米是 700 厘米。' },
    ],
  },
  {
    id: 'math-unit-mass-001',
    subject: 'math',
    topic: '千克和克',
    idea: '1 千克 = 1000 克，千克换克乘 1000。',
    example: '2 千克 500 克 = 2000 + 500 = 2500 克。',
    difficulty: 2,
    variants: [
      { question: '2 千克 500 克 = ? 克', answer: '2500', tip: '1 千克 = 1000 克。' },
      { question: '3 千克 = ? 克', answer: '3000', tip: '1 千克 = 1000 克。' },
      { question: '1500 克 = ? 千克', answer: '1.5', accepts: ['1千克500克'], tip: '除以 1000。' },
      { question: '4 千克 300 克 = ? 克', answer: '4300', tip: '4 千克是 4000 克。' },
    ],
  },
  {
    id: 'math-decimal-add-001',
    subject: 'math',
    topic: '小数加法',
    idea: '小数点对齐，从最低位加起。',
    example: '1.2 + 0.5：小数点对齐，2 + 5 = 7，所以 1.7。',
    difficulty: 2,
    variants: [
      { question: '1.2 + 0.5 = ?', answer: '1.7', tip: '小数点对齐再相加。' },
      { question: '2.4 + 1.3 = ?', answer: '3.7', tip: '小数点对齐再相加。' },
      { question: '0.8 + 0.7 = ?', answer: '1.5', tip: '满十要进位。' },
      { question: '3.6 + 2.9 = ?', answer: '6.5', tip: '小数点对齐再相加。' },
    ],
  },
  {
    id: 'math-time-001',
    subject: 'math',
    topic: '时和分',
    idea: '1 小时 = 60 分，时换分乘 60。',
    example: '2 小时 15 分 = 120 + 15 = 135 分。',
    difficulty: 1,
    variants: [
      { question: '2 小时 15 分 = ? 分', answer: '135', tip: '1 小时 = 60 分。' },
      { question: '1 小时 40 分 = ? 分', answer: '100', tip: '1 小时 = 60 分。' },
      { question: '90 分 = ? 小时', answer: '1.5', accepts: ['1小时30分', '1:30'], tip: '满 60 分就是 1 小时，余下 30 分是半 / 小时。' },
      { question: '3 小时 5 分 = ? 分', answer: '185', tip: '3 小时是 180 分。' },
    ],
  },
  {
    id: 'math-angle-001',
    subject: 'math',
    topic: '角的度数',
    idea: '直角 90°，平角 180°，一周 360°。',
    example: '两个直角拼起来是 90 + 90 = 180 度。',
    difficulty: 1,
    variants: [
      { question: '一个直角是多少度？', answer: '90', tip: '直角 90°。' },
      { question: '一个平角是多少度？', answer: '180', tip: '平角 180°。' },
      { question: '两个直角合起来是多少度？', answer: '180', tip: '90 + 90。' },
      { question: '90° 的角再添 45° 是多少度？', answer: '135', tip: '90 + 45。' },
    ],
  },
  {
    id: 'math-average-001',
    subject: 'math',
    topic: '平均数',
    idea: '平均数 = 总数 ÷ 份数。',
    example: '4、6、8：总数 18，18 ÷ 3 = 6。',
    difficulty: 3,
    variants: [
      { question: '4、6、8 的平均数是多少？', answer: '6', tip: '先求总数，再除以 3。' },
      { question: '5、7、9 的平均数是多少？', answer: '7', tip: '先求总数，再除以 3。' },
      { question: '10、20 的平均数是多少？', answer: '15', tip: '总数除以 2。' },
      { question: '2、4、6、8 的平均数是多少？', answer: '5', tip: '先求总数，再除以 4。' },
    ],
  },
];

/** Every knowledge point of every subject, maths first. */
export const KNOWLEDGE_CARDS: KnowledgeCard[] = [...MATH_CARDS, ...ENGLISH_CARDS, ...SCIENCE_CARDS];

export const CARD_BY_ID: Record<string, KnowledgeCard> = Object.fromEntries(KNOWLEDGE_CARDS.map((c) => [c.id, c]));
