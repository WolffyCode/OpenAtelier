import {
  agentIdSchema,
  chatItemSubject,
  defineChatRenderer,
  defineComposerControl,
  pendingRequestSubject,
  z,
  hostIdSchema,
  type ChatItem,
  type ChatRendererSpec,
  type ChatSessionInfo,
  type Context,
  type PermissionRequest,
} from '@openatelier/sdk';
import type { Context as RootContext } from 'cordis';
import { describe, expect, test, vi } from 'vitest';
import { createTestPlugins } from '../plugins/testing.ts';
import { ChatRendererRegistryService, FAILURES_BEFORE_DISABLED } from './chat-renderer-registry.ts';

const VIEW = { web: { platform: 'web' } } as const;
const SESSION: ChatSessionInfo = {
  hostId: hostIdSchema.parse('host-a'),
  agentId: agentIdSchema.parse('00000000-0000-4000-8000-000000000001'),
  cli: 'claude',
  model: null,
  cwd: '/repo',
  homePath: null,
  isDraft: false,
};

function renderer(
  id: string,
  match: ChatRendererSpec['match'],
  extra: Partial<ChatRendererSpec> = {},
) {
  return defineChatRenderer({ id, match, view: VIEW, ...extra });
}

function editItem(provider = 'claude', name = 'Edit'): ChatItem {
  return {
    id: 'seq:1',
    kind: 'tool.edit',
    provider,
    turnId: 't1',
    at: '2026-12-05T00:00:00.000Z',
    position: { epoch: 'e1', seqStart: 1, seqEnd: 1 },
    data: {
      callId: 'c1',
      name,
      status: 'completed',
      error: null,
      detail: { type: 'edit', filePath: 'a.ts', unifiedDiff: '@@' },
    },
  };
}

function setUp() {
  const { root, pluginTable, install } = createTestPlugins();
  const registry = new ChatRendererRegistryService(root, pluginTable);
  return { root, registry, install };
}

function idsOf(renderers: readonly { id: string }[]): string[] {
  return renderers.map((item) => item.id);
}

function installPlugin(root: RootContext, apply: (ctx: Context) => void) {
  return new Promise<{ dispose: () => Promise<void> }>((resolve) => {
    const fiber = root.plugin({
      name: 'alice.renderers',
      inject: ['chatRenderers'],
      apply(ctx: Context) {
        apply(ctx);
        resolve({ dispose: () => fiber.dispose() });
      },
    });
  });
}

describe('渲染器的匹配和优先级', () => {
  test('主人指定的 → 更具体的 → 第三方先于出厂 → priority 大的 → id；出厂看加载器挂的身份（需求 0106）', async () => {
    const { registry, install } = setUp();
    await install({
      id: 'openatelier.chat-renderers',
      kind: 'official',
      inject: ['chatRenderers'],
      apply: (ctx: Context) =>
        ctx.chatRenderers.register(
          renderer('openatelier.chat-renderers/edit', { kind: 'tool.edit', versions: [1] }),
        ),
    });
    // 没经加载器装的不算出厂，id 起成出厂的样子也一样
    registry.register(renderer('openatelier.fake/edit', { kind: 'tool.edit', versions: [1] }));
    registry.register(renderer('alice.diff/any-tool', { kind: 'tool.*', versions: [1] }));
    registry.register(renderer('bob.diff/edit', { kind: 'tool.edit', versions: [1] }));
    registry.register(
      renderer('carol.diff/edit', { kind: 'tool.edit', versions: [1] }, { priority: 5 }),
    );
    registry.register(
      renderer('dave.diff/claude-edit', {
        kind: 'tool.edit',
        versions: [1],
        toolName: 'Edit',
        cli: 'claude',
      }),
    );
    registry.register(
      renderer('erin.diff/codex', { kind: 'tool.edit', versions: [1], cli: 'codex' }),
    );
    const subject = chatItemSubject(editItem());

    expect(idsOf(registry.createScope().candidatesFor(subject))).toEqual([
      'dave.diff/claude-edit',
      'carol.diff/edit',
      'bob.diff/edit',
      'openatelier.fake/edit',
      'openatelier.chat-renderers/edit',
      'alice.diff/any-tool',
    ]);
    const preferred = registry.createScope({
      preferences: { 'tool.edit': 'openatelier.chat-renderers/edit' },
    });
    expect(preferred.candidatesFor(subject)[0]?.id).toBe('openatelier.chat-renderers/edit');
  });

  test('工具名和 CLI 能用 * 通配，没写的不限', () => {
    const { registry } = setUp();
    registry.register(
      renderer('alice.r/mcp', { kind: 'tool.*', versions: [1], toolName: 'mcp__*' }),
    );
    registry.register(renderer('alice.r/all', { kind: '*', versions: [1] }));

    const scope = registry.createScope();
    expect(
      idsOf(scope.candidatesFor(chatItemSubject(editItem('claude', 'mcp__fs__read')))),
    ).toEqual(['alice.r/mcp', 'alice.r/all']);
    expect(idsOf(scope.candidatesFor(chatItemSubject(editItem('claude', 'Edit'))))).toEqual([
      'alice.r/all',
    ]);
  });

  test('数据版本不认、schema 不过的让给下一个候选', () => {
    const { registry } = setUp();
    registry.register(
      renderer('alice.r/v2-only', { kind: 'tool.edit', versions: [2] }, { priority: 9 }),
    );
    registry.register(
      renderer(
        'alice.r/strict',
        { kind: 'tool.edit', versions: [1] },
        { priority: 8, schema: z.object({ name: z.literal('Write') }) },
      ),
    );
    registry.register(
      renderer(
        'alice.r/loose',
        { kind: 'tool.edit', versions: [1] },
        { priority: 7, schema: z.object({ name: z.string() }) },
      ),
    );
    const scope = registry.createScope();

    expect(idsOf(scope.candidatesFor(chatItemSubject(editItem())))).toEqual(['alice.r/loose']);
    expect(idsOf(scope.candidatesFor(chatItemSubject(editItem('claude', 'Write'))))).toEqual([
      'alice.r/strict',
      'alice.r/loose',
    ]);
  });

  test('待处理请求按 request.<种类> 匹配，schema 拿到的是整个请求', () => {
    const { registry } = setUp();
    registry.register(
      renderer(
        'alice.r/question',
        { kind: 'request.question', versions: [1] },
        { schema: z.object({ name: z.literal('AskUserQuestion') }) },
      ),
    );
    const request: PermissionRequest = {
      id: 'p1',
      provider: 'claude',
      name: 'AskUserQuestion',
      kind: 'question',
    };

    expect(pendingRequestSubject(request)).toMatchObject({
      kind: 'request.question',
      toolName: 'AskUserQuestion',
      cli: 'claude',
    });
    expect(idsOf(registry.createScope().candidatesFor(pendingRequestSubject(request)))).toEqual([
      'alice.r/question',
    ]);
  });
});

describe('出错和重新匹配', () => {
  test('同一个渲染器在一张卡里第 3 次出错就停用，别的卡不受影响', () => {
    const { registry } = setUp();
    const faulty = renderer('alice.r/faulty', { kind: 'tool.edit', versions: [1] });
    registry.register(faulty);
    registry.register(
      renderer('openatelier.chat-renderers/edit', { kind: 'tool.edit', versions: [1] }),
    );
    const subject = chatItemSubject(editItem());
    const scope = registry.createScope();
    const other = registry.createScope();
    const listener = vi.fn<() => void>();
    scope.subscribe(listener);

    for (let failure = 1; failure < FAILURES_BEFORE_DISABLED; failure += 1) {
      scope.reportFailure(faulty, subject, new Error('画不出来'));
    }
    expect(scope.candidatesFor(subject)[0]?.id).toBe('alice.r/faulty');
    expect(listener).not.toHaveBeenCalled();
    scope.reportFailure(faulty, subject, new Error('画不出来'));

    expect(idsOf(scope.candidatesFor(subject))).toEqual(['openatelier.chat-renderers/edit']);
    expect(listener).toHaveBeenCalledOnce();
    expect(other.candidatesFor(subject)[0]?.id).toBe('alice.r/faulty');
  });

  test('出错记日志：带渲染器 id 和种类，不带条目内容', () => {
    const { root, registry } = setUp();
    const warnings: string[] = [];
    root.logger.exporter({ export: (message) => warnings.push(String(message.args[0])) });
    const faulty = renderer('alice.r/faulty', { kind: 'tool.edit', versions: [1] });
    registry.register(faulty);

    registry.createScope().reportFailure(faulty, chatItemSubject(editItem()), new Error('坏了'));

    expect(warnings).toEqual(['渲染器 alice.r/faulty 画 tool.edit 时出错了（第 1 次）']);
  });

  test('插件卸掉时登记撤掉，范围通知重新匹配；重新装上从头计错', async () => {
    const { root, registry } = setUp();
    const scope = registry.createScope();
    const listener = vi.fn<() => void>();
    scope.subscribe(listener);
    const subject = chatItemSubject(editItem());
    const install = () =>
      installPlugin(root, (ctx) => {
        ctx.chatRenderers.register(renderer('alice.r/edit', { kind: 'tool.edit', versions: [1] }));
      });
    const plugin = await install();
    const [installed] = scope.candidatesFor(subject);
    if (installed === undefined) {
      throw new Error('插件的渲染器没登记上');
    }
    for (let failure = 0; failure < FAILURES_BEFORE_DISABLED; failure += 1) {
      scope.reportFailure(installed, subject, new Error('坏了'));
    }
    expect(scope.candidatesFor(subject)).toEqual([]);

    await plugin.dispose();
    expect(listener).toHaveBeenCalled();
    await install();

    expect(idsOf(scope.candidatesFor(subject))).toEqual(['alice.r/edit']);
  });

  test('同一个 id 登记两次报错；主人指定的换了通知重新匹配；dispose 后不再通知', () => {
    const { registry } = setUp();
    registry.register(renderer('alice.r/edit', { kind: 'tool.edit', versions: [1] }));
    expect(() =>
      registry.register(renderer('alice.r/edit', { kind: 'tool.*', versions: [1] })),
    ).toThrow('已经登记过了');
    const scope = registry.createScope();
    const listener = vi.fn<() => void>();
    scope.subscribe(listener);

    const before = scope.revision();
    scope.setPreferences({ 'tool.edit': 'alice.r/edit' });
    expect(listener).toHaveBeenCalledOnce();
    expect(scope.revision()).toBe(before + 1);
    scope.dispose();
    registry.register(renderer('bob.r/edit', { kind: 'tool.edit', versions: [1] }));
    expect(listener).toHaveBeenCalledOnce();
  });
});

function control(id: string, extra: Partial<Parameters<typeof defineComposerControl>[0]> = {}) {
  return defineComposerControl({ id, slot: 'toolbar', view: VIEW, ...extra });
}

function throwing(): boolean {
  throw new Error('when 坏了');
}

describe('输入区插槽', () => {
  test('按插槽分开，按 order 再按 id 排，when 不成立的不出现', () => {
    const { registry } = setUp();
    registry.addComposerControl(control('alice.c/late', { order: 50 }));
    registry.addComposerControl(control('alice.c/b'));
    registry.addComposerControl(control('alice.c/a'));
    registry.addComposerControl(
      control('alice.c/codex-only', { when: (info) => info.cli === 'codex' }),
    );
    registry.addComposerControl(control('alice.c/queue', { slot: 'above-input' }));

    const scope = registry.createScope();
    expect(idsOf(scope.controlsFor('toolbar', SESSION))).toEqual([
      'alice.c/a',
      'alice.c/b',
      'alice.c/late',
    ]);
    expect(idsOf(scope.controlsFor('toolbar', { ...SESSION, cli: 'codex' }))).toContain(
      'alice.c/codex-only',
    );
    expect(idsOf(scope.controlsFor('above-input', SESSION))).toEqual(['alice.c/queue']);
    expect(idsOf(scope.controlsFor('attachments', SESSION))).toEqual([]);
  });

  test('when 抛错的控件只隐藏它自己，并记日志；同一个 id 加两次报错', () => {
    const { root, registry } = setUp();
    const warnings: string[] = [];
    root.logger.exporter({ export: (message) => warnings.push(String(message.args[0])) });
    registry.addComposerControl(
      defineComposerControl({ id: 'alice.c/broken', slot: 'toolbar', when: throwing, view: VIEW }),
    );
    registry.addComposerControl(
      defineComposerControl({ id: 'alice.c/ok', slot: 'toolbar', view: VIEW }),
    );

    expect(idsOf(registry.createScope().controlsFor('toolbar', SESSION))).toEqual(['alice.c/ok']);
    expect(warnings).toEqual(['输入区控件 alice.c/broken 的 when 出错了，先不显示它']);
    expect(() =>
      registry.addComposerControl(
        defineComposerControl({ id: 'alice.c/ok', slot: 'toolbar', view: VIEW }),
      ),
    ).toThrow('已经加过了');
  });
});
