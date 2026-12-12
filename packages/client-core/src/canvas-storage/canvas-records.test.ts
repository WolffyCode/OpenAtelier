import { canvasIdSchema, tabIdSchema } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import {
  canvasSnapshotOf,
  EMPTY_CANVAS_BATCH,
  partitionBatchOf,
  reloadScopeOf,
  type CanvasRecord,
  type TabStateRecord,
} from './canvas-records.ts';

const CANVAS = canvasIdSchema.parse('canvas_a');
const OTHER_CANVAS = canvasIdSchema.parse('canvas_b');
const TAB = tabIdSchema.parse('tab_a');

function canvasRecord(name: string): CanvasRecord {
  return {
    id: CANVAS,
    name,
    icon: 'code',
    camera: { x: 0, y: 0, zoom: 1 },
    cards: [],
    groupCards: {},
  };
}

function tabRecord(text: string, canvasId = CANVAS): TabStateRecord {
  return { tabId: TAB, canvasId, component: 'openatelier.test/note', version: 1, state: { text } };
}

describe('画布在分区里的格式（需求 0281）', () => {
  test('画布的一批换成分区的一批：列表、画布、页签内容三类，页签内容按画布记组，删画布的页签内容按组删', () => {
    const list = { activeCanvasId: CANVAS, canvasOrder: [CANVAS] };
    const batch = partitionBatchOf({
      ...EMPTY_CANVAS_BATCH,
      list,
      putCanvases: [canvasRecord('一')],
      putTabStates: [tabRecord('字')],
      deleteCanvases: [OTHER_CANVAS],
      deleteTabStates: ['tab_gone'],
      deleteTabStatesOfCanvases: [OTHER_CANVAS],
      quarantine: [{ store: 'canvases', key: OTHER_CANVAS, raw: 1, reason: '坏了' }],
    });
    expect(batch).toEqual({
      put: [
        { collection: 'list', key: 'main', value: list },
        { collection: 'canvases', key: CANVAS, value: canvasRecord('一') },
        { collection: 'tabStates', key: TAB, group: CANVAS, value: tabRecord('字') },
      ],
      delete: [
        { collection: 'canvases', key: OTHER_CANVAS },
        { collection: 'tabStates', key: 'tab_gone' },
      ],
      deleteGroups: [{ collection: 'tabStates', group: OTHER_CANVAS }],
      quarantine: [{ collection: 'canvases', key: OTHER_CANVAS, raw: 1, reason: '坏了' }],
    });
  });

  test('分区读出来的按三类摆好；没有列表那一条是 undefined', () => {
    const snapshot = canvasSnapshotOf({
      canvases: [{ key: CANVAS, value: canvasRecord('一') }],
      tabStates: [{ key: TAB, group: CANVAS, value: tabRecord('字') }],
    });
    expect(snapshot).toEqual({
      list: undefined,
      canvases: [{ key: CANVAS, value: canvasRecord('一') }],
      tabStates: [{ key: TAB, value: tabRecord('字') }],
    });
  });

  test('别的窗口动了画布列表就整个重读；不然只重读动到的画布，页签内容按它记的组算，key 不像画布 id 的不算', () => {
    expect(reloadScopeOf({ kind: 'all' })).toEqual({ kind: 'all' });
    expect(
      reloadScopeOf({ kind: 'records', touched: [{ collection: 'list', key: 'main' }] }),
    ).toEqual({ kind: 'all' });
    expect(
      reloadScopeOf({
        kind: 'records',
        touched: [
          { collection: 'canvases', key: CANVAS },
          { collection: 'tabStates', key: TAB, group: OTHER_CANVAS },
          { collection: 'tabStates', key: 'tab_gone' },
          { collection: 'canvases', key: 'not-a-canvas' },
        ],
      }),
    ).toEqual({ kind: 'canvases', canvasIds: [CANVAS, OTHER_CANVAS] });
  });
});
