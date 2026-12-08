import { describe, expect, test } from 'vitest';
import { canvasIdSchema, tabIdSchema } from '../ids.ts';
import { WORKBENCH_STORAGE_SCHEMA, type StorageSchema } from './schema.ts';
import {
  changeOf,
  EMPTY_BATCH,
  isEmptyBatch,
  mergeBatches,
  parseStashedWrites,
  stashedRecordOf,
  type CanvasRecord,
  type TabStateRecord,
} from './records.ts';

const CANVAS = canvasIdSchema.parse('canvas_a');
const OTHER_CANVAS = canvasIdSchema.parse('canvas_b');
const TAB = tabIdSchema.parse('tab_a');

function canvasRecord(name: string): CanvasRecord {
  return { id: CANVAS, name, icon: 'code', scrollCol: 0, cards: [] };
}

function tabRecord(text: string, canvasId = CANVAS): TabStateRecord {
  return { tabId: TAB, canvasId, component: 'openatelier.test/note', version: 1, state: { text } };
}

describe('一批改动', () => {
  test('同一条记录后写的算数；删掉再写回来的算写回来', () => {
    const merged = mergeBatches([
      { ...EMPTY_BATCH, putCanvases: [canvasRecord('旧')], deleteTabStates: [TAB] },
      { ...EMPTY_BATCH, putCanvases: [canvasRecord('新')], putTabStates: [tabRecord('回来了')] },
    ]);
    expect(merged.putCanvases).toEqual([canvasRecord('新')]);
    expect(merged.deleteTabStates).toEqual([]);
    expect(merged.putTabStates).toEqual([tabRecord('回来了')]);
  });

  test('先写后删的不再写：画布删掉了，它先前要写的记录和页签内容都去掉', () => {
    const merged = mergeBatches([
      { ...EMPTY_BATCH, putCanvases: [canvasRecord('要删的')], putTabStates: [tabRecord('字')] },
      {
        ...EMPTY_BATCH,
        deleteCanvases: [CANVAS],
        deleteTabStatesOfCanvases: [CANVAS],
      },
    ]);
    expect(merged.putCanvases).toEqual([]);
    expect(merged.putTabStates).toEqual([]);
    expect(merged.deleteCanvases).toEqual([CANVAS]);
    expect(merged.deleteTabStatesOfCanvases).toEqual([CANVAS]);
  });

  test('别的画布的页签内容不受影响；meta 取后写的；隔离记录都留着', () => {
    const quarantine = {
      store: 'meta',
      key: 'main',
      raw: 1,
      reason: '坏了',
      at: 'now',
      appVersion: '1',
    } as const;
    const meta = { activeCanvasId: CANVAS, canvasOrder: [CANVAS], editorEpoch: 1 };
    const merged = mergeBatches([
      { ...EMPTY_BATCH, putTabStates: [tabRecord('别处', OTHER_CANVAS)], quarantine: [quarantine] },
      { ...EMPTY_BATCH, meta, deleteTabStatesOfCanvases: [CANVAS], quarantine: [quarantine] },
    ]);
    expect(merged.putTabStates).toEqual([tabRecord('别处', OTHER_CANVAS)]);
    expect(merged.meta).toEqual(meta);
    expect(merged.quarantine).toHaveLength(2);
  });

  test('空的一批什么都不写；广播的改动范围按画布记录和页签内容算', () => {
    expect(isEmptyBatch(EMPTY_BATCH)).toBe(true);
    const batch = {
      ...EMPTY_BATCH,
      putTabStates: [tabRecord('字', OTHER_CANVAS)],
      deleteCanvases: [CANVAS],
    };
    expect(isEmptyBatch(batch)).toBe(false);
    expect(changeOf(batch)).toEqual({ canvasIds: [CANVAS, OTHER_CANVAS], isMetaChanged: false });
  });

  test('暂存的改动读回来：存成 JSON 时丢掉的 meta 补成 undefined；认不出来的返回 undefined', () => {
    const stashed = { epoch: 4, batch: { ...EMPTY_BATCH, putCanvases: [canvasRecord('暂存')] } };
    const stored = stashedRecordOf(stashed, WORKBENCH_STORAGE_SCHEMA.version);
    const parsed = parseStashedWrites(JSON.parse(JSON.stringify(stored)), WORKBENCH_STORAGE_SCHEMA);
    expect(parsed).toEqual(stashed);
    expect(parsed?.batch.meta).toBeUndefined();
    expect(parseStashedWrites({ epoch: 'x' }, WORKBENCH_STORAGE_SCHEMA)).toBeUndefined();
    expect(parseStashedWrites(null, WORKBENCH_STORAGE_SCHEMA)).toBeUndefined();
  });

  test('第 1 版的页面暂存的改动（那时不带版本号）：读回来按迁移升到现在的版本，旧 id 换成新的', () => {
    const treeTab = {
      id: TAB,
      kind: 'content',
      component: 'openatelier.agents/tree',
      params: {},
      bound: { 'openatelier.agents/chat': 'card_chat' },
    };
    const canvas = {
      ...canvasRecord('暂存'),
      cards: [
        {
          id: 'card_tree',
          status: 'normal',
          rect: { col: 0, row: 0, w: 6, h: 14 },
          tabs: [treeTab],
          activeTabId: TAB,
        },
      ],
    };
    const chatState = { ...tabRecord('字'), component: 'openatelier.agents/chat' };
    const fromVersion1 = {
      epoch: 4,
      batch: { ...EMPTY_BATCH, putCanvases: [canvas], putTabStates: [chatState] },
    };
    const parsed = parseStashedWrites(
      JSON.parse(JSON.stringify(fromVersion1)),
      WORKBENCH_STORAGE_SCHEMA,
    );
    expect(parsed?.batch.putCanvases[0]?.cards[0]?.tabs[0]).toEqual({
      ...treeTab,
      component: 'openatelier.agent-tree/tree',
      bound: { 'openatelier.core/agent': 'card_chat' },
    });
    expect(parsed?.batch.putTabStates[0]?.component).toBe('openatelier.chat/chat');
    expect(parsed?.epoch).toBe(4);
  });

  test('暂存时的版本比程序要的新、迁移抛错：都当认不出来', () => {
    const stashed = { epoch: 4, batch: { ...EMPTY_BATCH, putCanvases: [canvasRecord('暂存')] } };
    const newer = stashedRecordOf(stashed, WORKBENCH_STORAGE_SCHEMA.version + 1);
    expect(parseStashedWrites(newer, WORKBENCH_STORAGE_SCHEMA)).toBeUndefined();
    const failing: StorageSchema = {
      version: 2,
      migrations: [
        {
          toVersion: 2,
          migrate: () => {
            throw new Error('测试注入的迁移失败');
          },
        },
      ],
    };
    expect(parseStashedWrites(stashedRecordOf(stashed, 1), failing)).toBeUndefined();
    expect(parseStashedWrites(stashedRecordOf(stashed, 2), failing)).toEqual(stashed);
  });
});
