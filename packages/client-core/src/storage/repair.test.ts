import { describe, expect, test } from 'vitest';
import { canvasIdSchema, isTabId } from '../ids.ts';
import { CARD_GAP } from '../layout/world.ts';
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

function cardOf(name: string, rect: { x: number; y: number; w: number; h: number }) {
  return {
    id: `card_${name}`,
    rect,
    z: 1,
    tabs: [{ id: `tab_${name}`, ...NOTE }],
    activeTabId: `tab_${name}`,
  };
}

function canvasOf(name: string, cards: readonly unknown[]) {
  return {
    id: `canvas_${name}`,
    name,
    icon: 'code',
    camera: { x: 0, y: 0, zoom: 1 },
    groupCards: {},
    cards,
  };
}

function snapshotOf(
  canvases: readonly { readonly id: string }[],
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
    const canvas = canvasOf('a', [cardOf('a', { x: 0, y: 0, w: 400, h: 400 })]);
    const repaired = repairWorkbench(snapshotOf([canvas]), CONTEXT);
    expect(repaired.isClean).toBe(true);
    expect(repaired.repairs.putCanvases).toEqual([]);
    expect(repaired.repairs.meta).toBeUndefined();
    expect(repaired.repairs.quarantine).toEqual([]);
    expect(repaired.layouts.get(canvasIdSchema.parse(canvas.id))?.cards).toHaveLength(1);
  });

  test('卡叠在一起是合法的，原样读回来；位置不是数、宽高不大于 0、坐标离谱地大的卡换到空位，内容还在，原记录进隔离表（需求 0186）', () => {
    const first = cardOf('first', { x: 0, y: 0, w: 400, h: 400 });
    const stacked = { ...cardOf('stacked', { x: 200, y: 200, w: 400, h: 400 }), z: 2 };
    const canvas = canvasOf('a', [first, stacked]);
    const clean = repairWorkbench(snapshotOf([canvas]), CONTEXT);
    expect(clean.isClean).toBe(true);
    expect(clean.layouts.get(canvasIdSchema.parse(canvas.id))?.cards).toEqual([first, stacked]);
    const lost = [
      cardOf('nan', { x: Number.NaN, y: 0, w: 400, h: 400 }),
      cardOf('flat', { x: 0, y: 0, w: 0, h: 400 }),
      cardOf('far', { x: 1e9, y: 0, w: 400, h: 400 }),
      { ...cardOf('noz', { x: 900, y: 0, w: 400, h: 400 }), z: 'top' },
    ];
    const broken = canvasOf('b', [first, ...lost]);
    const repaired = repairWorkbench(snapshotOf([broken]), CONTEXT);
    const cards = repaired.repairs.putCanvases[0]?.cards ?? [];
    expect(cards.map((card) => card.id)).toEqual([
      'card_first',
      'card_nan',
      'card_flat',
      'card_far',
      'card_noz',
    ]);
    const [kept, ...placed] = cards;
    expect(kept).toEqual(first);
    for (const card of placed.slice(0, 3)) {
      expect(Number.isFinite(card.rect.x)).toBe(true);
      expect(card.rect.w).toBeGreaterThan(0);
      expect(Math.abs(card.rect.x)).toBeLessThan(10_000);
    }
    // 换了位置的、层序读不出来的依次排在读得出来的最大层序（1）上面，不跟谁撞
    expect(placed.map((card) => card.z)).toEqual([2, 3, 4, 5]);
    expect(placed[3]).toMatchObject({ rect: { x: 900, y: 0, w: 400, h: 400 } });
    expect(cards[1]?.tabs).toEqual(lost[0]?.tabs);
    expect(repaired.repairs.quarantine).toEqual([
      expect.objectContaining({
        store: 'canvases',
        key: broken.id,
        raw: broken,
        appVersion: '1.2.3',
      }),
    ]);
    expect(repaired.problems.some((problem) => problem.includes('换到了空位'))).toBe(true);
    expect(repaired.isClean).toBe(false);
  });

  test('层序读不出来的卡排在所有读得出来的上面：后面的卡层序更大也不撞', () => {
    const noz = { ...cardOf('noz', { x: 0, y: 0, w: 400, h: 400 }), z: 'x' };
    const high = { ...cardOf('high', { x: 500, y: 0, w: 400, h: 400 }), z: 7 };
    const repaired = repairWorkbench(snapshotOf([canvasOf('z', [noz, high])]), CONTEXT);
    const cards = repaired.repairs.putCanvases[0]?.cards ?? [];
    expect(cards.map((card) => card.z)).toEqual([8, 7]);
  });

  test('画布记录缺了 groupCards：当作都没固定过，卡片照常读出来', () => {
    const card = cardOf('kept', { x: 0, y: 0, w: 400, h: 400 });
    const { id, name, icon, camera, cards } = canvasOf('g', [card]);
    const withoutGroups = { id, name, icon, camera, cards };
    const repaired = repairWorkbench(snapshotOf([withoutGroups]), CONTEXT);
    expect(repaired.repairs.putCanvases[0]).toMatchObject({ cards: [card], groupCards: {} });
  });

  test('没有页签的卡去掉；当前页签不在列表里改成第一个', () => {
    const empty = { ...cardOf('empty', { x: 0, y: 0, w: 400, h: 400 }), tabs: [] };
    const wrongActive = {
      ...cardOf('wrong', { x: 400, y: 0, w: 400, h: 400 }),
      activeTabId: 'tab_gone',
    };
    const repaired = repairWorkbench(snapshotOf([canvasOf('a', [empty, wrongActive])]), CONTEXT);
    const cards = repaired.repairs.putCanvases[0]?.cards ?? [];
    expect(cards.map((card) => card.id)).toEqual(['card_wrong']);
    expect(cards[0]?.activeTabId).toBe('tab_wrong');
  });

  test('页签 id 在两张画布之间重复：后出现的换新 id，它的内容拷一份给新 id，原来那条不动', () => {
    const shared = cardOf('shared', { x: 0, y: 0, w: 400, h: 400 });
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

  test('画布记录的 key 都不像画布 id：进隔离表后删掉，不出现在画布列表里', () => {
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

  test('meta 读不出来：原样进隔离表，从画布记录重建画布列表，当前画布取第一张', () => {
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
    expect(card?.rect).toMatchObject({ x: CARD_GAP, y: CARD_GAP });
    expect(
      tabIdsOf(repaired.layouts.get(canvasIdSchema.parse('canvas_a')) ?? EMPTY_CANVAS_LAYOUT),
    ).toEqual(['tab_good']);
    expect(repaired.repairs.quarantine).toHaveLength(1);
  });

  test('页签的别名不合规则：整理一下或者当没有，页签、组件和参数都还在（需求 0151）', () => {
    const tidied = { id: 'tab_tidied', ...NOTE, alias: ` ${'字'.repeat(70)} ` };
    const broken = { id: 'tab_broken', ...NOTE, alias: 3 };
    const rawCard = { ...cardOf('a', { x: 0, y: 0, w: 300, h: 300 }), tabs: [tidied, broken] };
    const repaired = repairWorkbench(snapshotOf([canvasOf('a', [rawCard])]), CONTEXT);
    const layout = repaired.layouts.get(canvasIdSchema.parse('canvas_a'));
    expect(layout?.cards[0]?.tabs).toEqual([
      { id: 'tab_tidied', ...NOTE, alias: '字'.repeat(60) },
      { id: 'tab_broken', ...NOTE },
    ]);
  });

  test('页签带的主机（需求 0255）照样读回来；没有主机的旧页签照常读出、不清', () => {
    const hosted = { id: 'tab_hosted', ...NOTE, hostId: 'host_本机' };
    const old = { id: 'tab_old', ...NOTE };
    const rawCard = { ...cardOf('a', { x: 0, y: 0, w: 300, h: 300 }), tabs: [hosted, old] };
    const repaired = repairWorkbench(snapshotOf([canvasOf('a', [rawCard])]), CONTEXT);
    const layout = repaired.layouts.get(canvasIdSchema.parse('canvas_a'));
    expect(layout?.cards[0]?.tabs).toEqual([hosted, old]);
  });

  test('组固定住的卡（需求 0150）：读回来，指向不在的卡的去掉；写坏了当没固定过、记一笔', () => {
    const stored = {
      ...canvasOf('a', [cardOf('a', { x: 0, y: 0, w: 400, h: 400 })]),
      groupCards: { 'tab_a#companion': 'card_a', group_gone: 'card_gone' },
    };
    const repaired = repairWorkbench(snapshotOf([stored]), CONTEXT);
    expect(repaired.layouts.get(canvasIdSchema.parse('canvas_a'))?.groupCards).toEqual({
      'tab_a#companion': 'card_a',
    });
    const broken = {
      ...canvasOf('a', [cardOf('a', { x: 0, y: 0, w: 400, h: 400 })]),
      groupCards: ['card_a'],
    };
    const repairedBroken = repairWorkbench(snapshotOf([broken]), CONTEXT);
    expect(repairedBroken.isClean).toBe(false);
    expect(repairedBroken.layouts.get(canvasIdSchema.parse('canvas_a'))?.groupCards).toEqual({});
  });
});
