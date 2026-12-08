import { describe, expect, test } from 'vitest';
import { canvasIdSchema, cardIdSchema, tabIdSchema } from '../ids.ts';
import { claimEditor, sweepOrphanTabStates } from './editor-claim.ts';
import {
  EMPTY_BATCH,
  parseStashedWrites,
  type CanvasRecord,
  type StoredSnapshot,
} from './records.ts';
import { WORKBENCH_STORAGE_SCHEMA } from './schema.ts';
import type { RepairContext } from './repair.ts';

const CONTEXT: RepairContext = {
  appVersion: '1.2.3',
  now: '2026-12-04T00:00:00.000Z',
  firstCanvas: { name: '主页', icon: 'house' },
  unreadableCanvas: { name: '读不出来的画布', icon: 'triangle-alert' },
};
const PREVIOUS_EPOCH = 6;

const TAB = tabIdSchema.parse('tab_a');
const CANVAS_ID = canvasIdSchema.parse('canvas_a');
const NOTE_TAB = {
  id: TAB,
  kind: 'content',
  component: 'openatelier.test/note',
  params: {},
} as const;
const CANVAS = {
  id: CANVAS_ID,
  name: '画布 A',
  icon: 'code',
  scrollCol: 0,
  cards: [
    {
      id: cardIdSchema.parse('card_a'),
      status: 'normal',
      rect: { col: 0, row: 0, w: 8, h: 8 },
      tabs: [NOTE_TAB],
      activeTabId: TAB,
    },
  ],
} as const satisfies CanvasRecord;

function stateOf(tabId: string) {
  return {
    key: tabId,
    value: {
      tabId,
      canvasId: CANVAS_ID,
      component: 'openatelier.test/note',
      version: 1,
      state: {},
    },
  };
}

const SNAPSHOT: StoredSnapshot = {
  meta: { activeCanvasId: CANVAS_ID, canvasOrder: [CANVAS_ID], editorEpoch: PREVIOUS_EPOCH },
  canvases: [{ key: CANVAS_ID, value: CANVAS }],
  tabStates: [stateOf('tab_a')],
};

describe('抢编辑权', () => {
  test('写入权编号加一，连同图标栏写回 meta；读出的工作台就是这个事务里读到的', () => {
    const { batch, result } = claimEditor(SNAPSHOT, { ...CONTEXT, stash: undefined });
    expect(result.epoch).toBe(PREVIOUS_EPOCH + 1);
    expect(batch.meta).toMatchObject({ editorEpoch: PREVIOUS_EPOCH + 1, canvasOrder: [CANVAS_ID] });
    expect(result.workbench.canvases.map((canvas) => canvas.id)).toEqual([CANVAS_ID]);
    expect(result.isStashApplied).toBe(false);
  });

  test('首次打开：预置的「主页」和 meta 在抢编辑权的同一个事务里写进去，编号从 1 开始', () => {
    const empty: StoredSnapshot = { meta: undefined, canvases: [], tabStates: [] };
    const { batch, result } = claimEditor(empty, { ...CONTEXT, stash: undefined });
    expect(result.epoch).toBe(1);
    expect(batch.putCanvases.map((canvas) => canvas.name)).toEqual(['主页']);
    expect(batch.meta).toMatchObject({
      editorEpoch: 1,
      canvasOrder: [result.workbench.activeCanvasId],
    });
  });

  test('暂存的改动：中间没人编辑过（编号没变）才补回去，补回去的也算进读出的工作台', () => {
    const renamed = { ...CANVAS, name: '改过名' };
    const stash = { epoch: PREVIOUS_EPOCH, batch: { ...EMPTY_BATCH, putCanvases: [renamed] } };
    const applied = claimEditor(SNAPSHOT, { ...CONTEXT, stash });
    expect(applied.result.isStashApplied).toBe(true);
    expect(applied.batch.putCanvases).toEqual([renamed]);
    expect(applied.result.workbench.canvases[0]?.name).toBe('改过名');
    const stale = claimEditor(SNAPSHOT, {
      ...CONTEXT,
      stash: { ...stash, epoch: PREVIOUS_EPOCH - 1 },
    });
    expect(stale.result.isStashApplied).toBe(false);
    expect(stale.batch.putCanvases).toEqual([]);
  });

  test('第 1 版页面写不进去暂存了一批（旧 id），同一个标签页刷新进第 2 版：补回去的是迁过的，库里不会再出现旧 id', () => {
    const v1Tab = {
      ...NOTE_TAB,
      component: 'openatelier.agents/tree',
      jump: { 'openatelier.agents/chat': { target: 'bound', group: 'openatelier.agents/chat' } },
      bound: { 'openatelier.agents/chat': 'card_a' },
    };
    const v1Canvas = { ...CANVAS, cards: [{ ...CANVAS.cards[0], tabs: [v1Tab] }] };
    // 第 1 版的程序存的暂存没有版本号，读回来要走存储实现的 parseStashedWrites
    const stored = JSON.parse(
      JSON.stringify({ epoch: PREVIOUS_EPOCH, batch: { ...EMPTY_BATCH, putCanvases: [v1Canvas] } }),
    );
    const stash = parseStashedWrites(stored, WORKBENCH_STORAGE_SCHEMA);
    const { batch, result } = claimEditor(SNAPSHOT, { ...CONTEXT, stash });
    expect(result.isStashApplied).toBe(true);
    expect(JSON.stringify(batch)).not.toContain('openatelier.agents');
    expect(batch.putCanvases[0]?.cards[0]?.tabs[0]).toEqual({
      ...NOTE_TAB,
      component: 'openatelier.agent-tree/tree',
      jump: { 'openatelier.core/agent': { target: 'bound', group: 'openatelier.core/agent' } },
      bound: { 'openatelier.core/agent': 'card_a' },
    });
  });
});

describe('启动清扫', () => {
  test('没有对应页签的内容先进隔离表再删，有页签的不动', () => {
    const snapshot = { ...SNAPSHOT, tabStates: [stateOf('tab_a'), stateOf('tab_orphan')] };
    const { batch, result } = sweepOrphanTabStates(snapshot, CONTEXT);
    expect(result).toBe(1);
    expect(batch.deleteTabStates).toEqual(['tab_orphan']);
    expect(batch.quarantine).toEqual([
      expect.objectContaining({
        store: 'tabStates',
        key: 'tab_orphan',
        raw: stateOf('tab_orphan').value,
      }),
    ]);
  });

  test('有记录没通过校验（要修）时不清：页签可能只是暂时对不上', () => {
    const broken = {
      ...SNAPSHOT,
      canvases: [{ key: CANVAS_ID, value: { ...CANVAS, scrollCol: -1 } }],
    };
    const snapshot = { ...broken, tabStates: [stateOf('tab_orphan')] };
    const { batch, result } = sweepOrphanTabStates(snapshot, CONTEXT);
    expect(result).toBe(0);
    expect(batch).toEqual(EMPTY_BATCH);
  });
});
