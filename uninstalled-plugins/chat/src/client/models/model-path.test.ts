import type { ProviderChoice } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { customSupplierOf, providersOf } from './chat-test-data.ts';
import {
  chosenModelOf,
  columnBeside,
  isCommittingColumn,
  modelRowsOf,
  pathThrough,
  rowBeside,
  type ModelBrowse,
  type Recall,
} from './model-path.ts';

const OPUS: ProviderChoice = { provider: 'claude', model: 'opus', thinkingOptionId: 'high' };
const GPT: ProviderChoice = { provider: 'codex', model: 'gpt', thinkingOptionId: null };

// 翻看时不知道上次用的什么
const NO_RECALL: Recall = { provider: () => null, cli: () => null };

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
    expect(pathThrough(browseOf(), step, { ...NO_RECALL, cli: () => GPT })).toEqual(GPT);
    expect(pathThrough(browseOf(), step, NO_RECALL)).toEqual(OPUS);
  });

  test('换模型时有原来那档强度就留着，没有用新模型的默认', () => {
    const next = pathThrough(browseOf(), { column: 'model', id: 'haiku' }, NO_RECALL);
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

/** 两个 CLI 加一个 claude 下自己配的 GLM。 */
function withGlm(patch: Parameters<typeof customSupplierOf>[0] = {}) {
  return [...providersOf(), customSupplierOf(patch)];
}

describe('模型提供方', () => {
  const GLM: ProviderChoice = { provider: 'glm-relay', model: 'glm-5', thinkingOptionId: null };
  test('CLI 一栏按 CLI 去重；模型提供方一栏官方在前，自己配的带说明跟在后面', () => {
    const browse = browseOf({ providers: withGlm() });
    expect(modelRowsOf('cli', browse).map((row) => row.id)).toEqual(['claude', 'codex']);
    const suppliers = modelRowsOf('supplier', browse);
    expect(suppliers.map((row) => [row.id, row.label, row.detail])).toEqual([
      ['claude', '', null],
      ['glm-relay', 'GLM 中转', '智谱 GLM，走中转'],
    ]);
    expect(suppliers.map((row) => row.isSelected)).toEqual([true, false]);
  });

  test('走在自己配的那一项上：CLI 一栏还是高亮 claude，模型换成它的', () => {
    const browse = browseOf({ path: GLM, providers: withGlm() });
    expect(modelRowsOf('cli', browse).find((row) => row.isSelected)?.id).toBe('claude');
    expect(modelRowsOf('model', browse).map((row) => row.label)).toEqual(['GLM-5']);
  });

  test('出了状况能选的标橙写原因，用不了的变灰', () => {
    const warned = modelRowsOf(
      'supplier',
      browseOf({ providers: withGlm({ status: 'error', error: '密钥不对' }) }),
    ).at(-1);
    expect(warned).toMatchObject({ isWarning: true, isDisabled: false, problem: '密钥不对' });
    const off = modelRowsOf(
      'supplier',
      browseOf({ providers: withGlm({ status: 'unavailable', error: '没装' }) }),
    ).at(-1);
    expect(off).toMatchObject({ isDisabled: true, problem: '没装' });
  });

  test('点模型提供方换成它上次的选择；回到正在用的 CLI 时停在正在用的那一项', () => {
    const providers = withGlm();
    const recall: Recall = { provider: (id) => (id === 'glm-relay' ? GLM : OPUS), cli: () => OPUS };
    const onSupplier = pathThrough(
      browseOf({ providers }),
      { column: 'supplier', id: 'glm-relay' },
      recall,
    );
    expect(onSupplier).toEqual(GLM);
    const back = pathThrough(
      browseOf({ path: GPT, used: GLM, providers }),
      { column: 'cli', id: 'claude' },
      recall,
    );
    expect(back).toEqual(GLM);
  });

  test('按钮上：自己配的写它的名字、图标按它的 CLI；列表里找不到了写「找不到」', () => {
    const chosen = chosenModelOf(GLM, withGlm());
    expect(chosen).toMatchObject({
      cli: 'claude',
      cliName: 'Claude Code',
      supplier: { kind: 'custom', label: 'GLM 中转', isWarning: false },
      modelName: 'GLM-5',
    });
    expect(chosenModelOf(GLM, providersOf()).supplier).toEqual({ kind: 'missing' });
    expect(chosenModelOf(OPUS, providersOf()).supplier).toEqual({ kind: 'official' });
  });

  test('这个 CLI 的模型表还在加载：按钮上不写原始 id，算「模型在加载」（需求 0137）', () => {
    const loading = providersOf().map((provider) =>
      provider.id === 'claude' ? { ...provider, status: 'loading' as const, models: [] } : provider,
    );
    expect(chosenModelOf(OPUS, loading)).toMatchObject({
      modelName: '',
      isModelLoading: true,
      strengths: [],
    });
    expect(chosenModelOf(OPUS, providersOf()).isModelLoading).toBe(false);
  });

  test('模型表已经读到、里面没有这个模型：照旧写它的 id，不算在加载', () => {
    const chosen = chosenModelOf({ ...OPUS, model: 'opus-next' }, providersOf());
    expect(chosen).toMatchObject({ modelName: 'opus-next', isModelLoading: false });
  });
});
