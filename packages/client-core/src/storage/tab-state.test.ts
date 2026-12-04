import { defineModel, z, type Context } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { canvasIdSchema, tabIdSchema } from '../ids.ts';
import { restoreTabState, tabStateRecordOf } from './tab-state.ts';

const TAB = tabIdSchema.parse('tab_note');
const CANVAS = canvasIdSchema.parse('canvas_main');
const CONTEXT = { tabId: TAB, appVersion: '1.2.3', now: '2026-12-04T00:00:00.000Z' };
const SECOND_VERSION = 2;
const THIRD_VERSION = 3;

interface Note {
  readonly text: string;
}

// 第 1 版存 { body }，第 2 版改成 { text }：迁移函数把旧的升上来
const noteModel = defineModel({
  type: 'openatelier.test/note',
  params: z.object({}),
  persisted: z.object({ text: z.string() }),
  persistedVersion: SECOND_VERSION,
  migrate(raw, fromVersion) {
    if (fromVersion === 1 && typeof raw === 'object' && raw !== null && 'body' in raw) {
      return { text: String(raw.body) };
    }
    throw new Error(`认不出第 ${fromVersion} 版`);
  },
  commands: {},
  create(_ctx: Context, _params: Record<string, never>, persisted: Note | undefined) {
    const state: Note = persisted ?? { text: '' };
    return { state, commands: {}, snapshot: ({ text }) => ({ text }) };
  },
});

const plainModel = defineModel({
  type: 'openatelier.test/plain',
  params: z.object({}),
  commands: {},
  create(_ctx: Context, _params: Record<string, never>) {
    return { state: {}, commands: {} };
  },
});

function recordOf(version: number, state: unknown, component: string = noteModel.type) {
  return { tabId: TAB, canvasId: CANVAS, component, version, state };
}

describe('页签存下来的内容：校验和迁移', () => {
  test('没存过、或者组件不存内容：从初始状态开始', () => {
    expect(restoreTabState(undefined, noteModel, CONTEXT)).toEqual({ kind: 'fresh' });
    expect(restoreTabState(recordOf(1, {}), plainModel, CONTEXT)).toEqual({ kind: 'fresh' });
  });

  test('版本跟组件声明的一样：按 persisted 校验后原样交给模型', () => {
    const restored = restoreTabState(
      recordOf(SECOND_VERSION, { text: '你好' }),
      noteModel,
      CONTEXT,
    );
    expect(restored).toEqual({ kind: 'restored', persisted: { text: '你好' } });
  });

  test('版本比组件声明的旧：按组件的迁移函数升上来', () => {
    const restored = restoreTabState(recordOf(1, { body: '旧的字' }), noteModel, CONTEXT);
    expect(restored).toEqual({ kind: 'restored', persisted: { text: '旧的字' } });
  });

  test('迁移出错：原数据进隔离表，这个页签回到初始状态', () => {
    const raw = recordOf(1, { nothing: true });
    const restored = restoreTabState(raw, noteModel, CONTEXT);
    expect(restored).toEqual({
      kind: 'reset',
      quarantine: expect.objectContaining({
        store: 'tabStates',
        key: TAB,
        raw,
        appVersion: '1.2.3',
        at: CONTEXT.now,
      }),
    });
  });

  test('内容认不出来（不合 persisted、记录结构不对、组件对不上）：都回到初始状态并隔离', () => {
    const cases = [
      recordOf(SECOND_VERSION, { text: 42 }),
      { tabId: TAB, state: 'oops' },
      recordOf(SECOND_VERSION, { text: '别人的' }, 'openatelier.test/other'),
    ];
    for (const raw of cases) {
      expect(restoreTabState(raw, noteModel, CONTEXT)).toMatchObject({
        kind: 'reset',
        quarantine: { raw },
      });
    }
  });

  test('版本比组件声明的新：按「打不开」处理，不改不删', () => {
    const restored = restoreTabState(recordOf(THIRD_VERSION, { text: '新的' }), noteModel, CONTEXT);
    expect(restored).toEqual({ kind: 'newer' });
  });

  test('没写迁移函数的组件读到旧版本：按迁移失败处理', () => {
    const strictModel = defineModel({
      type: 'openatelier.test/strict',
      params: z.object({}),
      persisted: z.object({ text: z.string() }),
      persistedVersion: SECOND_VERSION,
      commands: {},
      create(_ctx: Context, _params: Record<string, never>) {
        return { state: {}, commands: {}, snapshot: () => ({ text: '' }) };
      },
    });
    const restored = restoreTabState(
      recordOf(1, { text: '旧' }, strictModel.type),
      strictModel,
      CONTEXT,
    );
    expect(restored.kind).toBe('reset');
  });

  test('把 snapshot 的结果做成记录：带上组件的版本；不合 persisted 时抛错', () => {
    const record = tabStateRecordOf({
      tabId: TAB,
      canvasId: CANVAS,
      model: noteModel,
      snapshot: { text: '存' },
    });
    expect(record).toEqual(recordOf(SECOND_VERSION, { text: '存' }));
    expect(() =>
      tabStateRecordOf({ tabId: TAB, canvasId: CANVAS, model: noteModel, snapshot: { text: 1 } }),
    ).toThrow('expected string');
    expect(() =>
      tabStateRecordOf({ tabId: TAB, canvasId: CANVAS, model: plainModel, snapshot: {} }),
    ).toThrow('不存内容');
  });
});
