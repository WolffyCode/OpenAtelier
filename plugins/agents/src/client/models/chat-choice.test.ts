import { describe, expect, test } from 'vitest';
import {
  choiceForProvider,
  cliReadinessOf,
  currentChoiceOf,
  defaultChoiceOf,
  recallCliChoice,
  withModel,
} from './chat-choice.ts';
import { agentOf, conversationOf, customSupplierOf, providersOf } from './chat-test-data.ts';

const [CLAUDE, CODEX] = providersOf();

describe('选 CLI、模型、强度、模式', () => {
  test('没用过时：第一个能用的 CLI，它的默认模型、模型的默认强度、CLI 的默认模式', () => {
    expect(defaultChoiceOf(providersOf(), [])).toEqual({
      provider: 'claude',
      model: 'opus',
      thinkingOptionId: 'high',
      modeId: 'default',
    });
  });

  test('上次用的 CLI 还能用就用它，带上它上次的模型、强度、模式', () => {
    const agents = [
      agentOf({ provider: 'claude', createdAt: '2026-12-01T00:00:00Z' }),
      agentOf({
        provider: 'codex',
        model: 'gpt',
        thinkingOptionId: 'high',
        currentModeId: 'auto',
        createdAt: '2026-12-04T00:00:00Z',
      }),
    ];
    expect(defaultChoiceOf(providersOf(), agents)).toEqual({
      provider: 'codex',
      model: 'gpt',
      thinkingOptionId: 'high',
      modeId: 'auto',
    });
  });

  test('上次的 CLI 不能用了换第一个能用的；都不能用时为 null', () => {
    const agents = [agentOf({ provider: 'codex' })];
    const providers = providersOf({ codex: { status: 'unavailable' } });
    expect(defaultChoiceOf(providers, agents)?.provider).toBe('claude');
    const none = providersOf({ claude: { status: 'error' }, codex: { status: 'loading' } });
    expect(defaultChoiceOf(none, agents)).toBeNull();
  });

  test('上次的模型、强度、模式现在不能用了，各自回到默认', () => {
    const agents = [
      agentOf({
        provider: 'claude',
        model: 'gone',
        thinkingOptionId: 'max',
        currentModeId: 'gone',
      }),
    ];
    expect(CLAUDE && choiceForProvider(CLAUDE, agents)).toEqual({
      provider: 'claude',
      model: 'opus',
      thinkingOptionId: 'high',
      modeId: 'default',
    });
  });

  test('换模型时新模型没有原来那档强度，换成新模型的默认强度', () => {
    if (CLAUDE === undefined || CODEX === undefined) {
      throw new Error('测试数据少了 CLI');
    }
    const choice = choiceForProvider(CLAUDE, []);
    expect(withModel(choice, CLAUDE, 'haiku')).toMatchObject({
      model: 'haiku',
      thinkingOptionId: null,
    });
    expect(withModel({ ...choice, thinkingOptionId: 'low' }, CLAUDE, 'opus').thinkingOptionId).toBe(
      'low',
    );
  });

  test('现在的选择：草稿看草稿的，对话看对话的，有暂存的切换时看暂存的', () => {
    const draftChoice = { provider: 'codex', model: 'gpt' };
    expect(currentChoiceOf(undefined)).toBeNull();
    const draft = conversationOf({
      phase: 'draft',
      draft: { text: '', attachments: [], workspaceId: null, choice: draftChoice },
    });
    expect(currentChoiceOf(draft)).toBe(draftChoice);
    const live = conversationOf({ agent: agentOf() });
    expect(currentChoiceOf(live)).toEqual({
      provider: 'claude',
      model: 'opus',
      thinkingOptionId: 'high',
      modeId: 'default',
    });
    expect(currentChoiceOf({ ...live, stagedSwitch: draftChoice })).toBe(draftChoice);
  });
});

describe('换到某个 CLI 时停在哪', () => {
  const providers = [...providersOf(), customSupplierOf()];

  test('这个 CLI 下面最近用过自己配的模型提供方：回到它，带上它上次的模型', () => {
    const agents = [
      agentOf({ provider: 'claude', createdAt: '2026-12-01T00:00:00Z' }),
      agentOf({ provider: 'glm-relay', model: 'glm-5', createdAt: '2026-12-03T00:00:00Z' }),
      agentOf({ provider: 'codex', model: 'gpt', createdAt: '2026-12-05T00:00:00Z' }),
    ];
    expect(recallCliChoice('claude', providers, agents)).toMatchObject({
      provider: 'glm-relay',
      model: 'glm-5',
    });
  });

  test('没用过、或者上次那个现在用不了：停在官方', () => {
    expect(recallCliChoice('claude', providers, [])?.provider).toBe('claude');
    const off = [...providersOf(), customSupplierOf({ status: 'unavailable' })];
    expect(recallCliChoice('claude', off, [agentOf({ provider: 'glm-relay' })])?.provider).toBe(
      'claude',
    );
  });

  test('列表里没有这个 CLI、列表还没到：不知道停在哪', () => {
    expect(recallCliChoice('gemini', providers, [])).toBeNull();
    expect(recallCliChoice('claude', null, [])).toBeNull();
  });
});

test('新对话能不能发：有选择就能；列表没到、还有在加载的是加载中；都用不了是没有', () => {
  const unavailable = { status: 'unavailable', error: '没装' } as const;
  expect(cliReadinessOf({ provider: 'claude' }, null)).toBe('ready');
  expect(cliReadinessOf(null, null)).toBe('loading');
  expect(cliReadinessOf(null, providersOf({ codex: { status: 'loading' } }))).toBe('loading');
  expect(cliReadinessOf(null, providersOf({ claude: unavailable, codex: unavailable }))).toBe(
    'none',
  );
});
