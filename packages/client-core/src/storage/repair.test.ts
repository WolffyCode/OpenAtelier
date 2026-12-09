import { describe, expect, test } from 'vitest';
import { GRID_ROWS } from '@openatelier/sdk';
import { canvasIdSchema, isTabId } from '../ids.ts';
import type { StoredSnapshot } from './records.ts';
import { EMPTY_CANVAS_LAYOUT, tabIdsOf } from './repair-canvas.ts';
import { repairWorkbench, type RepairContext } from './repair.ts';

const CONTEXT: RepairContext = {
  appVersion: '1.2.3',
  now: '2026-12-04T00:00:00.000Z',
  firstCanvas: { name: '主页', icon: 'house' },
  unreadableCanvas: { name: '读不出来的画布', icon: 'triangle-alert' },
};

const NOTE = { kind: 'content', component: 'alice.req-board/note', params: {} } as const;

function cardOf(name: string, rect: { col: number; row: number; w: number; h: number }) {
  return {
    id: `card_${name}`,
    status: 'normal',
    rect,
    tabs: [{ id: `tab_${name}`, ...NOTE }],
    activeTabId: `tab_${name}`,
  };
}

function canvasOf(name: string, cards: readonly unknown[]) {
  return { id: `canvas_${name}`, name, icon: 'code', scrollCol: 0, cards };
}

function snapshotOf(
  canvases: readonly ReturnType<typeof canvasOf>[],
  extra: Partial<StoredSnapshot> = {},
): StoredSnapshot {
  return {
    meta: {
      activeCanvasId: canvases[0]?.id ?? null,
      canvasOrder: canvases.map((canvas) => canvas.id),
      editorEpoch: 3,
    },
    canvases: canvases.map((canvas) => ({ key: canvas.id, value: canvas })),
    tabStates: [],
    ...extra,
  };
}

function noteState(tabId: string, canvasId: string, text: string) {
  return {
    key: tabId,
    value: {
      tabId,
      canvasId,
      component: NOTE.component,
      version: 1,
      state: { draft: text, saved: text },
    },
  };
}

describe('坏数据的修复', () => {
  test('存储里什么都没有是首次打开：预置一张空的「主页」，连同 meta 写回去', () => {
    const repaired = repairWorkbench({ meta: undefined, canvases: [], tabStates: [] }, CONTEXT);
    expect(repaired.canvases).toEqual([
      { id: repaired.activeCanvasId, name: '主页', icon: 'house' },
    ]);
    expect(repaired.repairs.putCanvases).toHaveLength(1);
    expect(repaired.repairs.meta?.canvasOrder).toEqual([repaired.activeCanvasId]);
    expect(repaired.isClean).toBe(true);
  });

  test('原样通过校验的数据什么都不改：没有修复，可以清扫', () => {
    const canvas = canvasOf('a', [cardOf('a', { col: 0, row: 0, w: 8, h: 8 })]);
    const repaired = repairWorkbench(snapshotOf([canvas]), CONTEXT);
    expect(repaired.isClean).toBe(true);
    expect(repaired.repairs.putCanvases).toEqual([]);
    expect(repaired.repairs.meta).toBeUndefined();
    expect(repaired.repairs.quarantine).toEqual([]);
    expect(repaired.layouts.get(canvasIdSchema.parse(canvas.id))?.cards).toHaveLength(1);
  });

  test('跟别的卡重叠、越界的卡换到空位，内容还在；原记录进隔离表，写回修好的', () => {
    const first = cardOf('first', { col: 0, row: 0, w: 8, h: 8 });
    const overlapping = cardOf('overlap', { col: 4, row: 4, w: 8, h: 8 });
    const outside = cardOf('outside', { col: 0, row: 12, w: 8, h: 8 });
    const canvas = canvasOf('a', [first, overlapping, outside]);
    const repaired = repairWorkbench(snapshotOf([canvas]), CONTEXT);
    const cards = repaired.repairs.putCanvases[0]?.cards ?? [];
    expect(cards.map((card) => card.id)).toEqual(['card_first', 'card_overlap', 'card_outside']);
    expect(cards[0]).toMatchObject({ rect: first.rect });
    const rects = cards.flatMap((card) => (card.status === 'floating' ? [] : [card.rect]));
    for (const [index, rect] of rects.entries()) {
      for (const other of rects.slice(index + 1)) {
        const isApart =
          rect.col + rect.w <= other.col ||
          other.col + other.w <= rect.col ||
          rect.row + rect.h <= other.row ||
          other.row + other.h <= rect.row;
        expect(isApart).toBe(true);
      }
      expect(rect.row + rect.h).toBeLessThanOrEqual(GRID_ROWS);
    }
    expect(cards[1]?.tabs).toEqual(overlapping.tabs);
    expect(repaired.repairs.quarantine).toEqual([
      expect.objectContaining({
        store: 'canvases',
        key: canvas.id,
        raw: canvas,
        appVersion: '1.2.3',
      }),
    ]);
    expect(repaired.problems.some((problem) => problem.includes('换到了空位'))).toBe(true);
    expect(repaired.isClean).toBe(false);
  });

  test('没有页签的卡去掉；当前页签不在列表里改成第一个', () => {
    const empty = { ...cardOf('empty', { col: 0, row: 0, w: 8, h: 8 }), tabs: [] };
    const wrongActive = {
      ...cardOf('wrong', { col: 8, row: 0, w: 8, h: 8 }),
      activeTabId: 'tab_gone',
    };
    const repaired = repairWorkbench(snapshotOf([canvasOf('a', [empty, wrongActive])]), CONTEXT);
    const cards = repaired.repairs.putCanvases[0]?.cards ?? [];
    expect(cards.map((card) => card.id)).toEqual(['card_wrong']);
    expect(cards[0]?.activeTabId).toBe('tab_wrong');
  });

  test('页签 id 在两张画布之间重复：后出现的换新 id，它的内容拷一份给新 id，原来那条不动', () => {
    const shared = cardOf('shared', { col: 0, row: 0, w: 8, h: 8 });
    const copy = { ...shared, id: 'card_copy' };
    const first = canvasOf('first', [shared]);
    const second = canvasOf('second', [copy]);
    const snapshot = snapshotOf([first, second], {
      tabStates: [noteState('tab_shared', first.id, '原来的字')],
    });
    const repaired = repairWorkbench(snapshot, CONTEXT);
    const renamed = repaired.layouts.get(canvasIdSchema.parse(second.id))?.cards[0];
    const newTabId = renamed?.tabs[0]?.id;
    expect(newTabId).not.toBe('tab_shared');
    expect(isTabId(newTabId)).toBe(true);
    expect(renamed?.activeTabId).toBe(newTabId);
    expect(repaired.layouts.get(canvasIdSchema.parse(first.id))?.cards[0]?.tabs[0]?.id).toBe(
      'tab_shared',
    );
    expect(repaired.repairs.putTabStates).toEqual([
      expect.objectContaining({
        tabId: newTabId,
        canvasId: second.id,
        state: { draft: '原来的字', saved: '原来的字' },
      }),
    ]);
    expect(repaired.repairs.putCanvases.map((record) => record.id)).toEqual([second.id]);
    expect(repaired.repairs.quarantine.map((record) => record.key)).toEqual([second.id]);
  });

  test('整条画布记录读不出来：原样进隔离表，显示为空白，它的页签内容不删', () => {
    const broken = { id: 'canvas_broken', name: '调试', icon: 'bug', scrollCol: 'oops', cards: 1 };
    const snapshot: StoredSnapshot = {
      meta: { activeCanvasId: 'canvas_broken', canvasOrder: ['canvas_broken'], editorEpoch: 1 },
      canvases: [{ key: 'canvas_broken', value: broken }],
      tabStates: [noteState('tab_kept', 'canvas_broken', '还在')],
    };
    const repaired = repairWorkbench(snapshot, CONTEXT);
    expect(repaired.unreadableCanvasIds.has(canvasIdSchema.parse('canvas_broken'))).toBe(true);
    expect(repaired.canvases).toEqual([{ id: 'canvas_broken', name: '调试', icon: 'bug' }]);
    // 坏记录留在存储里：每次启动都认得出它读不出来，启动清扫就永远不会清它的页签内容
    expect(repaired.repairs.putCanvases).toEqual([]);
    expect(repaired.isClean).toBe(false);
    expect(repaired.repairs.quarantine).toEqual([
      expect.objectContaining({
        store: 'canvases',
        key: 'canvas_broken',
        raw: broken,
        reason: '画布记录读不出来',
      }),
    ]);
    expect(repaired.repairs.deleteTabStates).toEqual([]);
    expect(repaired.repairs.deleteTabStatesOfCanvases).toEqual([]);
    expect(repaired.tabStates.has('tab_kept')).toBe(true);
  });

  test('画布记录的 key 都不像画布 id：进隔离表后删掉，不出现在图标栏上', () => {
    const snapshot: StoredSnapshot = {
      meta: { activeCanvasId: null, canvasOrder: [], editorEpoch: 1 },
      canvases: [{ key: 'garbage', value: 42 }],
      tabStates: [],
    };
    const repaired = repairWorkbench(snapshot, CONTEXT);
    expect(repaired.canvases).toEqual([]);
    expect(repaired.repairs.deleteCanvases).toEqual(['garbage']);
    expect(repaired.repairs.quarantine).toEqual([
      expect.objectContaining({ key: 'garbage', raw: 42 }),
    ]);
  });

  test('meta 读不出来：原样进隔离表，从画布记录重建图标栏，当前画布取第一张', () => {
    const second = canvasOf('b', []);
    const first = canvasOf('a', []);
    const snapshot = snapshotOf([second, first], { meta: { canvasOrder: 'oops' } });
    const repaired = repairWorkbench(snapshot, CONTEXT);
    expect(repaired.canvases.map((canvas) => canvas.name)).toEqual(['a', 'b']);
    expect(repaired.activeCanvasId).toBe(first.id);
    expect(repaired.repairs.meta).toMatchObject({
      canvasOrder: [first.id, second.id],
      activeCanvasId: first.id,
    });
    expect(repaired.repairs.quarantine).toEqual([
      expect.objectContaining({ store: 'meta', key: 'main', raw: { canvasOrder: 'oops' } }),
    ]);
  });

  test('meta 里列着的画布没有记录就去掉，没列着的接在后面，当前画布不在就取第一张', () => {
    const listed = canvasOf('listed', []);
    const unlisted = canvasOf('unlisted', []);
    const snapshot = snapshotOf([listed, unlisted], {
      meta: {
        activeCanvasId: 'canvas_gone',
        canvasOrder: ['canvas_gone', listed.id],
        editorEpoch: 5,
      },
    });
    const repaired = repairWorkbench(snapshot, CONTEXT);
    expect(repaired.canvases.map((canvas) => canvas.id)).toEqual([listed.id, unlisted.id]);
    expect(repaired.repairs.meta).toEqual({
      canvasOrder: [listed.id, unlisted.id],
      activeCanvasId: listed.id,
      editorEpoch: 5,
      isPersistenceGranted: undefined,
    });
  });

  test('一张画布都没有、当前画布是 null 也是正常的（画布可以删光）', () => {
    const snapshot: StoredSnapshot = {
      meta: { activeCanvasId: null, canvasOrder: [], editorEpoch: 2 },
      canvases: [],
      tabStates: [],
    };
    const repaired = repairWorkbench(snapshot, CONTEXT);
    expect(repaired.canvases).toEqual([]);
    expect(repaired.activeCanvasId).toBeNull();
    expect(repaired.isClean).toBe(true);
  });

  test('认不出来的页签去掉、位置读不出来的卡找个空位放，原记录进隔离表', () => {
    const goodTab = { id: 'tab_good', ...NOTE };
    const rawCard = {
      id: 'card_loose',
      tabs: [goodTab, { id: 'tab_bad' }],
      activeTabId: 'tab_good',
    };
    const repaired = repairWorkbench(snapshotOf([canvasOf('a', [rawCard])]), CONTEXT);
    const card = repaired.repairs.putCanvases[0]?.cards[0];
    expect(card?.tabs).toEqual([goodTab]);
    expect(card).toMatchObject({ status: 'normal', rect: { col: 0, row: 0 } });
    expect(
      tabIdsOf(repaired.layouts.get(canvasIdSchema.parse('canvas_a')) ?? EMPTY_CANVAS_LAYOUT),
    ).toEqual(['tab_good']);
    expect(repaired.repairs.quarantine).toHaveLength(1);
  });

  test('页签的别名不合规则：整理一下或者当没有，页签、组件和参数都还在（需求 0151）', () => {
    const tidied = { id: 'tab_tidied', ...NOTE, alias: ` ${'字'.repeat(70)} ` };
    const broken = { id: 'tab_broken', ...NOTE, alias: 3 };
    const rawCard = { ...cardOf('a', { col: 0, row: 0, w: 6, h: 6 }), tabs: [tidied, broken] };
    const repaired = repairWorkbench(snapshotOf([canvasOf('a', [rawCard])]), CONTEXT);
    const layout = repaired.layouts.get(canvasIdSchema.parse('canvas_a'));
    expect(layout?.cards[0]?.tabs).toEqual([
      { id: 'tab_tidied', ...NOTE, alias: '字'.repeat(60) },
      { id: 'tab_broken', ...NOTE },
    ]);
  });

  test('组固定住的卡（需求 0150）：读回来，指向不在的卡的去掉；以前没有这一项的照样干净；写坏了当没固定过、记一笔', () => {
    const stored = {
      ...canvasOf('a', [cardOf('a', { col: 0, row: 0, w: 8, h: 8 })]),
      groupCards: { 'tab_a#companion': 'card_a', group_gone: 'card_gone' },
    };
    const repaired = repairWorkbench(snapshotOf([stored]), CONTEXT);
    expect(repaired.layouts.get(canvasIdSchema.parse('canvas_a'))?.groupCards).toEqual({
      'tab_a#companion': 'card_a',
    });
    const old = repairWorkbench(
      snapshotOf([canvasOf('a', [cardOf('a', { col: 0, row: 0, w: 8, h: 8 })])]),
      CONTEXT,
    );
    expect(old.isClean).toBe(true);
    expect(old.layouts.get(canvasIdSchema.parse('canvas_a'))?.groupCards).toEqual({});
    const broken = {
      ...canvasOf('a', [cardOf('a', { col: 0, row: 0, w: 8, h: 8 })]),
      groupCards: ['card_a'],
    };
    const repairedBroken = repairWorkbench(snapshotOf([broken]), CONTEXT);
    expect(repairedBroken.isClean).toBe(false);
    expect(repairedBroken.layouts.get(canvasIdSchema.parse('canvas_a'))?.groupCards).toEqual({});
  });
});
