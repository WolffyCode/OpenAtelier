import type { CardId } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { cardIdSchema, tabIdSchema } from '../ids.ts';
import { VISIBLE_COLS, type GridRect } from '../layout/grid.ts';
import {
  cardsBesides,
  isOnGrid,
  rectsOfStatus,
  requireCard,
  requireTab,
  scrollViewOf,
  tabStateSchema,
  tidyTabAlias,
  type CanvasState,
  type CardState,
  type FloatBox,
  type GridPlacement,
} from './canvas-state.ts';

const NOTE = { kind: 'content', component: 'openatelier.test/note', params: {} } as const;
const BOX: FloatBox = { left: 0.25, top: 0.25, width: 0.5, height: 0.5 };

function cardId(name: string): CardId {
  return cardIdSchema.parse(`card_${name}`);
}

function gridCard(
  name: string,
  status: 'normal' | 'pinned',
  rect: GridRect,
): CardState & GridPlacement {
  return {
    id: cardId(name),
    status,
    rect,
    tabs: [{ id: tabIdSchema.parse(`tab_${name}`), ...NOTE }],
    activeTabId: tabIdSchema.parse(`tab_${name}`),
  };
}

function floatingCard(name: string): CardState {
  return {
    id: cardId(name),
    status: 'floating',
    box: BOX,
    tabs: [{ id: tabIdSchema.parse(`tab_${name}`), ...NOTE }],
    activeTabId: tabIdSchema.parse(`tab_${name}`),
  };
}

const normalLeft = gridCard('a', 'normal', { col: 0, row: 0, w: 8, h: 6 });
const normalRight = gridCard('b', 'normal', { col: 10, row: 0, w: 8, h: 6 });
const pinnedCard = gridCard('p', 'pinned', { col: 2, row: 2, w: 6, h: 4 });
const floater = floatingCard('f');
const cards = [normalLeft, normalRight, pinnedCard, floater];

const state: CanvasState = { scrollCol: 4, cards, groupCards: {}, maximizedCardId: null };

describe('scrollViewOf', () => {
  test('看得到的列数就是一整屏，固定的卡不占普通卡的列', () => {
    expect(scrollViewOf(12)).toEqual({ firstCol: 12, colCount: VISIBLE_COLS });
  });
});

describe('isOnGrid', () => {
  test('普通卡和固定卡占网格，悬浮的卡不占', () => {
    expect(isOnGrid(normalLeft)).toBe(true);
    expect(isOnGrid(pinnedCard)).toBe(true);
    expect(isOnGrid(floater)).toBe(false);
  });
});

describe('cardsBesides', () => {
  test('只算同状态的其他卡：普通卡看不到固定的和悬浮的', () => {
    expect(cardsBesides(cards, normalLeft)).toEqual([
      { id: normalRight.id, rect: normalRight.rect },
    ]);
  });

  test('固定的卡只看到别的固定卡；一张都没有时是空的', () => {
    expect(cardsBesides(cards, pinnedCard)).toEqual([]);
    const other = gridCard('q', 'pinned', { col: 10, row: 0, w: 4, h: 3 });
    expect(cardsBesides([pinnedCard, other], pinnedCard)).toEqual([
      { id: other.id, rect: { col: 10, row: 0, w: 4, h: 3 } },
    ]);
  });

  test('悬浮的卡谁都碰不到', () => {
    expect(cardsBesides(cards, floater)).toEqual([]);
  });
});

describe('rectsOfStatus', () => {
  test('按状态挑出占的位置，悬浮的卡一概不在里面', () => {
    expect(rectsOfStatus(cards, 'normal')).toEqual([normalLeft.rect, normalRight.rect]);
    expect(rectsOfStatus(cards, 'pinned')).toEqual([pinnedCard.rect]);
  });
});

describe('requireCard 和 requireTab', () => {
  test('找得到就返回那张卡、那个页签在第几个', () => {
    expect(requireCard(state, cardId('b'))).toBe(normalRight);
    expect(requireTab(state, tabIdSchema.parse('tab_p'))).toEqual({ card: pinnedCard, index: 0 });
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
