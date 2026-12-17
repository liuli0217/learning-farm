/**
 * The shop (request §一 step 5, §二 day 2 and day 7). Prices are this build's estimates,
 * except the fence, which the story says the starting coins must cover.
 *
 * The seed is not a decoration: it goes into the seed bag, and its price lives in
 * RULES.seedPrice so the mechanics sheet can state it.
 */
import { RULES } from '../systems/rules';
import type { ShopItem } from '../systems/types';

export const SHOP_ITEMS: ShopItem[] = [
  {
    id: 'seed',
    name: '一颗种子',
    price: RULES.seedPrice,
    limit: 0,
    kind: 'seed',
    blurb: '没有种子时买一颗，马上就能再种一格。',
  },
  { id: 'fence', name: '小栅栏', price: 40, limit: 3, blurb: '围在地的四周，农场立刻像个小院子。' },
  { id: 'flowerbed', name: '花坛', price: 60, limit: 3, blurb: '一格彩色花坛，成熟的作物摆在旁边特别好看。', unlockLevel: 3 },
  { id: 'lamp', name: '小路灯', price: 80, limit: 2, blurb: '放在农场入口，傍晚也亮着。' },
  { id: 'path', name: '农场小路', price: 90, limit: 1, blurb: '从入口铺到田地边，Lv.7 后还能多摆一件大型装饰。', unlockLevel: 7 },
  { id: 'nest', name: '动物窝', price: 120, limit: 1, blurb: '给小动物住的小窝，农场里最气派的一件。' },
];

export const SHOP_BY_ID: Record<string, ShopItem> = Object.fromEntries(SHOP_ITEMS.map((s) => [s.id, s]));
