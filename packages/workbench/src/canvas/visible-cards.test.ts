import { cardIdSchema, tabIdSchema, type GridRect } from '@openatelier/client-core';
import type { CardId } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import type { GridCard } from './card-layers.ts';
import { scrollCardsToDraw } from './visible-cards.ts';

const NOTE = { kind: 'content', component: 'openatelier.test/note', params: {} } as const;
// 眼前是第 40～72 列
const VIEW = { firstCol: 40, colCount: 32 };
const NOTHING_DRAGGED = { pushedRects: new Map<CardId, GridRect>(), kept: new Set<CardId>() };

function card(name: string, col: number): GridCard {
  const tabId = tabIdSchema.parse(`tab_${name}`);
  return {
    id: cardIdSchema.parse(`card_${name}`),
    status: 'normal',
    rect: { col, row: 0, w: 8, h: 6 },
    tabs: [{ id: tabId, ...NOTE }],
    activeTabId: tabId,
  };
}

function namesOf(cards: readonly GridCard[]): string[] {
  return cards.map((each) => each.id.replace('card_', ''));
}

describe('普通卡只画眼前这一屏左右的', () => {
  test('跟眼前左右各多 16 列有重叠的才画：再远的连框也不画', () => {
    const cards = [
      card('far-left', 10),
      card('left', 17),
      card('in', 50),
      card('right', 87),
      card('far-right', 88),
    ];
    expect(namesOf(scrollCardsToDraw(cards, VIEW, NOTHING_DRAGGED))).toEqual([
      'left',
      'in',
      'right',
    ]);
  });

  test('拖动中让位让进眼前的卡也画：按让位后的位置算', () => {
    const pushed = card('pushed', 100);
    const pushedRects = new Map([[pushed.id, { col: 60, row: 0, w: 8, h: 6 }]]);
    expect(namesOf(scrollCardsToDraw([pushed], VIEW, { pushedRects, kept: new Set() }))).toEqual([
      'pushed',
    ]);
  });

  test('正被拖着的、放大的卡一直画着，滚多远都在', () => {
    const lifted = card('lifted', 300);
    expect(
      namesOf(
        scrollCardsToDraw([lifted], VIEW, { pushedRects: new Map(), kept: new Set([lifted.id]) }),
      ),
    ).toEqual(['lifted']);
  });
});
