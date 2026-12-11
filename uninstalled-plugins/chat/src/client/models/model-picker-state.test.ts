import type { ProviderChoice } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { providersOf } from './chat-test-data.ts';
import {
  afterColumnMove,
  afterKey,
  afterPick,
  type ModelPickerContext,
  type OpenModelPicker,
} from './model-picker-state.ts';

const OPUS: ProviderChoice = { provider: 'claude', model: 'opus', thinkingOptionId: 'high' };
const GPT: ProviderChoice = { provider: 'codex', model: 'gpt', thinkingOptionId: null };
const CONTEXT: ModelPickerContext = {
  used: OPUS,
  providers: providersOf(),
  recall: { provider: () => GPT, cli: () => GPT },
};

function openAt(
  column: OpenModelPicker['column'],
  patch: Partial<OpenModelPicker> = {},
): OpenModelPicker {
  return { column, path: OPUS, query: '', isSingle: false, ...patch };
}

describe('点一项', () => {
  test('点 CLI 只是翻看：路径换过去，什么都不交出去，停在这一栏；搜索词清掉', () => {
    const step = afterPick(openAt('cli', { query: 'op' }), { column: 'cli', id: 'codex' }, CONTEXT);
    expect(step).toEqual({ open: openAt('cli', { path: GPT }), committed: null });
  });

  test('点模型就选定，接着到强度栏；新模型没有强度可选就留在模型栏', () => {
    const opus = afterPick(openAt('model'), { column: 'model', id: 'opus' }, CONTEXT);
    expect(opus).toMatchObject({ open: { column: 'strength' }, committed: { model: 'opus' } });
    const haiku = afterPick(openAt('model'), { column: 'model', id: 'haiku' }, CONTEXT);
    expect(haiku).toMatchObject({ open: { column: 'model' }, committed: { model: 'haiku' } });
  });

  test('点强度就选定，还停在强度栏', () => {
    const step = afterPick(openAt('strength'), { column: 'strength', id: 'low' }, CONTEXT);
    expect(step.committed).toEqual({ ...OPUS, thinkingOptionId: 'low' });
    expect(step.open.column).toBe('strength');
  });

  test('一次一栏时点哪一栏都往里走，也能一栏一栏退回来', () => {
    const open = openAt('cli', { isSingle: true });
    const step = afterPick(open, { column: 'cli', id: 'claude' }, CONTEXT);
    expect(step.open.column).toBe('supplier');
    expect(afterColumnMove(step.open, -1, CONTEXT).column).toBe('cli');
  });
});

describe('键盘', () => {
  test('↑↓ 只是翻看，↩ 才选定', () => {
    const moved = afterKey(openAt('strength'), 'ArrowUp', CONTEXT);
    expect(moved).toMatchObject({ open: { path: { thinkingOptionId: 'low' } }, committed: null });
    const entered = afterKey(moved?.open ?? openAt('strength'), 'Enter', CONTEXT);
    expect(entered?.committed).toMatchObject({ thinkingOptionId: 'low' });
  });

  test('←→ 换栏；↩ 在前两栏是往右走', () => {
    expect(afterKey(openAt('model'), 'ArrowLeft', CONTEXT)?.open.column).toBe('supplier');
    expect(afterKey(openAt('cli'), 'Enter', CONTEXT)).toEqual({
      open: openAt('supplier'),
      committed: null,
    });
  });

  test('别的键不管', () => {
    expect(afterKey(openAt('cli'), 'a', CONTEXT)).toBeNull();
  });
});
