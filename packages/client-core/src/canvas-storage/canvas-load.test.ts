import { canvasIdSchema, cardIdSchema, tabIdSchema } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { EMPTY_PARTITION_BATCH, type PartitionSnapshot } from '../storage/records.ts';
import { loadCanvas, sweepOrphanTabStates } from './canvas-load.ts';
import type { CanvasRecord } from './canvas-records.ts';
import type { RepairContext } from './repair.ts';

const CONTEXT: RepairContext = {
  firstCanvas: { name: '主页', icon: 'house' },
  unreadableCanvas: { name: '读不出来的画布', icon: 'alert' },
};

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
  camera: { x: 0, y: 0, zoom: 1 },
  groupCards: {},
  cards: [
    {
      id: cardIdSchema.parse('card_a'),
      rect: { x: 0, y: 0, w: 400, h: 400 },
      z: 1,
      tabs: [NOTE_TAB],
      activeTabId: TAB,
    },
  ],
} as const satisfies CanvasRecord;

function stateOf(tabId: string) {
  return {
    key: tabId,
    group: CANVAS_ID,
    value: {
      tabId,
      canvasId: CANVAS_ID,
      component: 'openatelier.test/note',
      version: 1,
      state: {},
    },
  };
}

const SNAPSHOT: PartitionSnapshot = {
  list: [{ key: 'main', value: { activeCanvasId: CANVAS_ID, canvasOrder: [CANVAS_ID] } }],
  canvases: [{ key: CANVAS_ID, value: CANVAS }],
  tabStates: [stateOf('tab_a')],
};

describe('读画布分区（需求 0281）', () => {
  test('读出的工作台就是这一份；什么都不用修时不写', () => {
    const { batch, result } = loadCanvas(SNAPSHOT, CONTEXT);
    expect(result.canvases.map((canvas) => canvas.id)).toEqual([CANVAS_ID]);
    expect(result.isClean).toBe(true);
    expect(batch).toEqual(EMPTY_PARTITION_BATCH);
  });

  test('首次打开：预置的「主页」和画布列表一起写进去', () => {
    const { batch, result } = loadCanvas({}, CONTEXT);
    const id = result.activeCanvasId;
    expect(batch.put).toEqual([
      { collection: 'list', key: 'main', value: { activeCanvasId: id, canvasOrder: [id] } },
      expect.objectContaining({ collection: 'canvases', key: id }),
    ]);
    expect(result.canvases.map((canvas) => canvas.name)).toEqual(['主页']);
  });
});

describe('启动清扫', () => {
  test('没有对应页签的内容先进隔离表再删，有页签的不动', () => {
    const snapshot = { ...SNAPSHOT, tabStates: [stateOf('tab_a'), stateOf('tab_orphan')] };
    const { batch, result } = sweepOrphanTabStates(snapshot, CONTEXT);
    expect(result).toBe(1);
    expect(batch.delete).toEqual([{ collection: 'tabStates', key: 'tab_orphan' }]);
    expect(batch.quarantine).toEqual([
      expect.objectContaining({
        collection: 'tabStates',
        key: 'tab_orphan',
        raw: stateOf('tab_orphan').value,
      }),
    ]);
  });

  test('有记录没通过校验（要修）时不清：页签可能只是暂时对不上', () => {
    const broken = {
      ...SNAPSHOT,
      canvases: [{ key: CANVAS_ID, value: { ...CANVAS, camera: { x: 0, y: 0, zoom: 9 } } }],
    };
    const snapshot = { ...broken, tabStates: [stateOf('tab_orphan')] };
    const { batch, result } = sweepOrphanTabStates(snapshot, CONTEXT);
    expect(result).toBe(0);
    expect(batch).toEqual(EMPTY_PARTITION_BATCH);
  });
});
