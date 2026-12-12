import { cardIdSchema, tabIdSchema } from '@openatelier/sdk';
import type { CardId } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { HOME_CAMERA, type WorldRect } from '../layout/world.ts';
import {
  cameraSchema,
  cardStateSchema,
  requireCard,
  requireTab,
  tabStateSchema,
  tidyTabAlias,
  topZOf,
  type CanvasState,
  type CardState,
} from './canvas-state.ts';

const NOTE = { kind: 'content', component: 'openatelier.test/note', params: {} } as const;

function cardId(name: string): CardId {
  return cardIdSchema.parse(`card_${name}`);
}

function cardAt(name: string, rect: WorldRect, z: number): CardState {
  return {
    id: cardId(name),
    rect,
    z,
    tabs: [{ id: tabIdSchema.parse(`tab_${name}`), ...NOTE }],
    activeTabId: tabIdSchema.parse(`tab_${name}`),
  };
}

const below = cardAt('a', { x: 0, y: 0, w: 400, h: 300 }, 1);
const above = cardAt('b', { x: 200, y: 100, w: 400, h: 300 }, 3);
const state: CanvasState = {
  camera: HOME_CAMERA,
  cards: [above, below],
  groupCards: {},
  maximizedCardId: null,
  recentlyClosed: [],
};

describe('topZOf', () => {
  test('最上面那张卡的叠放先后，跟数组顺序无关；一张卡都没有时是 0', () => {
    expect(topZOf(state.cards)).toBe(3);
    expect(topZOf([])).toBe(0);
  });
});

describe('卡片和镜头的 schema（需求 0186）', () => {
  test('世界坐标可以是负数和小数，叠在别的卡上也行', () => {
    const parsed = cardStateSchema.parse({
      ...below,
      rect: { x: -120.5, y: -40, w: 300.25, h: 200 },
    });
    expect(parsed.rect).toEqual({ x: -120.5, y: -40, w: 300.25, h: 200 });
  });

  test('位置不是有限的数、宽高不大于 0、坐标离谱地大、叠放先后不是整数时读不出来', () => {
    const rects = [
      { x: Number.NaN, y: 0, w: 100, h: 100 },
      { x: 0, y: Number.POSITIVE_INFINITY, w: 100, h: 100 },
      { x: 0, y: 0, w: 0, h: 100 },
      { x: 0, y: 0, w: 100, h: -1 },
      { x: 1e9, y: 0, w: 100, h: 100 },
    ];
    for (const rect of rects) {
      expect(cardStateSchema.safeParse({ ...below, rect }).success).toBe(false);
    }
    expect(cardStateSchema.safeParse({ ...below, z: 1.5 }).success).toBe(false);
  });

  test('镜头的缩放只认 10%～200%', () => {
    expect(cameraSchema.safeParse({ x: 0, y: 0, zoom: 0.1 }).success).toBe(true);
    expect(cameraSchema.safeParse({ x: 0, y: 0, zoom: 2 }).success).toBe(true);
    expect(cameraSchema.safeParse({ x: 0, y: 0, zoom: 0.05 }).success).toBe(false);
    expect(cameraSchema.safeParse({ x: 0, y: 0, zoom: 2.5 }).success).toBe(false);
  });
});

describe('requireCard 和 requireTab', () => {
  test('找得到就返回那张卡、那个页签在第几个', () => {
    expect(requireCard(state, cardId('b'))).toBe(above);
    expect(requireTab(state, tabIdSchema.parse('tab_a'))).toEqual({ card: below, index: 0 });
  });

  test('找不到时报错', () => {
    expect(() => requireCard(state, cardId('missing'))).toThrow('画布上没有卡片 card_missing');
    expect(() => requireTab(state, tabIdSchema.parse('tab_missing'))).toThrow(
      '画布上没有页签 tab_missing',
    );
  });
});

describe('存下来的页签别名（需求 0151）', () => {
  const stored = { id: 'tab_a', ...NOTE };

  test('没有别名、有别名的都读得回来', () => {
    expect(tabStateSchema.safeParse(stored).success).toBe(true);
    expect(tabStateSchema.parse({ ...stored, alias: '周报' })).toMatchObject({ alias: '周报' });
  });

  test('不合规则的整理一下：去掉前后空白，超过 60 个字的截到 60 个字', () => {
    expect(tabStateSchema.parse({ ...stored, alias: ' 周报 ' })).toEqual({
      ...stored,
      alias: '周报',
    });
    expect(tabStateSchema.parse({ ...stored, alias: '字'.repeat(61) })).toEqual({
      ...stored,
      alias: '字'.repeat(60),
    });
  });

  test('整理完是空的、不是文字的当没有别名，页签照样读得回来', () => {
    for (const alias of ['', '   ', 3, null]) {
      expect(tabStateSchema.parse({ ...stored, alias })).toEqual(stored);
    }
  });
});

describe('tidyTabAlias（需求 0151）', () => {
  test('去掉前后空白；超过 60 个字的截到 60 个字，截完末尾的空白也去掉；整理完是空的给 null', () => {
    expect(tidyTabAlias('  周报 ')).toBe('周报');
    expect(tidyTabAlias(`${'字'.repeat(59)} 尾巴`)).toBe('字'.repeat(59));
    expect(tidyTabAlias('字'.repeat(60))).toBe('字'.repeat(60));
    expect(tidyTabAlias('   ')).toBeNull();
  });

  test('截在 emoji 中间时去掉剩下的半个：59 个字加一个 emoji 留下 59 个字（需求 0151 审核）', () => {
    const tidied = tidyTabAlias(`${'字'.repeat(59)}😀`);
    expect(tidied).toBe('字'.repeat(59));
    expect(tidied?.isWellFormed()).toBe(true);
    expect(tidyTabAlias(`${'字'.repeat(58)}😀`)).toBe(`${'字'.repeat(58)}😀`);
  });
});
