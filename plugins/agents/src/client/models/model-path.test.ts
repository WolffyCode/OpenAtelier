import type { ProviderChoice } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { providersOf } from './chat-test-data.ts';
import {
  columnBeside,
  isCommittingColumn,
  modelRowsOf,
  pathThrough,
  rowBeside,
  type ModelBrowse,
} from './model-path.ts';

const OPUS: ProviderChoice = { provider: 'claude', model: 'opus', thinkingOptionId: 'high' };
const GPT: ProviderChoice = { provider: 'codex', model: 'gpt', thinkingOptionId: null };

function browseOf(patch: Partial<ModelBrowse> = {}): ModelBrowse {
  return { path: OPUS, used: OPUS, providers: providersOf(), query: '', ...patch };
}

function clisInUse(browse: ModelBrowse): string[] {
  return modelRowsOf('cli', browse)
    .filter((row) => row.isInUse)
    .map((row) => row.id);
}

describe('每一栏列什么', () => {
  test('右边几栏跟着高亮的路径走；默认的模型和强度标出来', () => {
    expect(modelRowsOf('model', browseOf()).map((row) => row.label)).toEqual(['Opus', 'Haiku']);
    expect(modelRowsOf('model', browseOf({ path: GPT })).map((row) => row.label)).toEqual(['GPT']);
    const strengths = modelRowsOf('strength', browseOf());
    expect(strengths.filter((row) => row.isDefault).map((row) => row.id)).toEqual(['high']);
  });

  test('翻到别处时，现在生效的那一项打勾；就在高亮路径上时不打', () => {
    expect(clisInUse(browseOf())).toEqual([]);
    expect(clisInUse(browseOf({ path: GPT }))).toEqual(['claude']);
  });

  test('翻看别的模型时，强度栏不给别的模型的那一档打勾', () => {
    const path = { ...OPUS, model: 'haiku', thinkingOptionId: null };
    expect(modelRowsOf('model', browseOf({ path })).find((row) => row.isInUse)?.id).toBe('opus');
    expect(modelRowsOf('strength', browseOf({ path }))).toEqual([]);
  });

  test('用不了的 CLI 照样列出，点不了，带着原因', () => {
    const providers = providersOf({ codex: { status: 'unavailable', error: '没装 codex' } });
    expect(modelRowsOf('cli', browseOf({ providers }))[1]).toMatchObject({
      isDisabled: true,
      problem: '没装 codex',
    });
  });

  test('搜模型按名字找，不分大小写', () => {
    expect(modelRowsOf('model', browseOf({ query: ' HAI ' })).map((row) => row.id)).toEqual([
      'haiku',
    ]);
  });
});

describe('走到一行以后', () => {
  test('换 CLI 用它上次的；还不知道时不动', () => {
    const step = { column: 'cli', id: 'codex' } as const;
    expect(pathThrough(browseOf(), step, () => GPT)).toEqual(GPT);
    expect(pathThrough(browseOf(), step, () => null)).toEqual(OPUS);
  });

  test('换模型时有原来那档强度就留着，没有用新模型的默认', () => {
    const next = pathThrough(browseOf(), { column: 'model', id: 'haiku' }, () => null);
    expect(next).toMatchObject({ model: 'haiku', thinkingOptionId: null });
  });

  test('点模型和强度才算选定', () => {
    expect((['cli', 'supplier', 'model', 'strength'] as const).filter(isCommittingColumn)).toEqual([
      'model',
      'strength',
    ]);
  });
});

describe('键盘', () => {
  test('左右到头就停；模型没有强度可选时走不进强度栏', () => {
    expect(columnBeside('cli', -1, true)).toBe('cli');
    expect(columnBeside('model', 1, true)).toBe('strength');
    expect(columnBeside('model', 1, false)).toBe('model');
  });

  test('上下跳过用不了的，到头就停', () => {
    const providers = providersOf({ codex: { status: 'unavailable', error: null } });
    const rows = modelRowsOf('cli', browseOf({ providers }));
    expect(rowBeside(rows, 1)?.id).toBe('claude');
    expect(rowBeside(modelRowsOf('cli', browseOf()), 1)?.id).toBe('codex');
    expect(rowBeside([], 1)).toBeUndefined();
  });
});
