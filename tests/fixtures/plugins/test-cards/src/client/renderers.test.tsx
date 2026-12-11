import {
  agentIdSchema,
  defineChatRenderer,
  hostIdSchema,
  type ChatItem,
  type ChatSessionInfo,
  type PermissionRequest,
  type ProviderChoice,
} from '@openatelier/sdk';
import {
  createMemoryConfig,
  createRecordingOpen,
  createTestChatRenderers,
} from '@openatelier/testkit';
import {
  ChatFallbackProvider,
  chatItemView,
  ChatItemSlot,
  ComposerControls,
  LocaleProvider,
  PendingRequestSlot,
  type ChatFallbackViewProps,
  type ChatItemViewProps,
  type PendingRequestActions,
} from '@openatelier/ui';
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, onTestFinished, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import manifest from '../../plugin.json' with { type: 'json' };
import * as cardFixture from './index.ts';
import { ANSWER, FAULTY_FILE_SUFFIX } from './views/renderers.tsx';

const BUILTIN_PLUGIN_ID = 'openatelier.chat-renderers';
const BUILTIN_ID = 'openatelier.chat-renderers/edit';
const BUILTIN_TEXT = '自带的 diff';
// 比夹具的默认 0 高：第三方只能靠「出厂排在第三方后面」这一条盖过它，不能靠 priority 或 id 的顺序
const BUILTIN_PRIORITY = 100;
const FALLBACK_TEXT = '兜底';
const LOCALE = 'zh-CN';
const TOOLBAR = 'toolbar';
const EMPTY_DRAFT = '';
const SESSION: ChatSessionInfo = {
  hostId: hostIdSchema.parse('host-a'),
  agentId: agentIdSchema.parse('00000000-0000-4000-8000-000000000001'),
  cli: 'claude',
  model: null,
  cwd: '/fixture',
  homePath: null,
  isDraft: false,
};

function BuiltinEdit(): ReactNode {
  return <div>{BUILTIN_TEXT}</div>;
}

function TestFallback(props: ChatFallbackViewProps): ReactNode {
  return <div>{[FALLBACK_TEXT, props.subject.kind].join(' ')}</div>;
}

// 出厂插件里的 tool.edit 渲染器还没写（agent对话框那份需求做），这里经加载器装一个出厂角色的替身插件，当「自带的」
const builtinEdit = defineChatRenderer({
  id: BUILTIN_ID,
  priority: BUILTIN_PRIORITY,
  match: { kind: 'tool.edit', versions: [1] },
  view: { web: chatItemView(BuiltinEdit) },
});

function editItem(id: string, filePath: string): ChatItem {
  return {
    id,
    kind: 'tool.edit',
    provider: 'claude',
    turnId: 't1',
    at: '2026-12-05T00:00:00.000Z',
    position: { epoch: 'e1', seqStart: 1, seqEnd: 1 },
    data: {
      callId: id,
      name: 'Edit',
      status: 'completed',
      error: null,
      detail: { type: 'edit', filePath: `/fixture/${filePath}`, unifiedDiff: '-a\n+b' },
    },
  };
}

function render(element: ReactNode): void {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  act(() =>
    root.render(
      <LocaleProvider locale={LOCALE}>
        <ChatFallbackProvider view={TestFallback}>{element}</ChatFallbackProvider>
      </LocaleProvider>,
    ),
  );
  onTestFinished(() => {
    act(() => root.unmount());
    container.remove();
  });
}

const itemActions: ChatItemViewProps['actions'] = {
  copy: vi.fn<(text: string) => void>(),
  setExpanded: vi.fn<(isExpanded: boolean) => void>(),
};
const requestActions = (answer: PendingRequestActions['answer']): PendingRequestActions => ({
  approve: vi.fn<PendingRequestActions['approve']>(),
  deny: vi.fn<PendingRequestActions['deny']>(),
  answer,
});

async function setUp() {
  // 夹具的入口同时登记卡片和配置组件，要等 open、config：给假的，入口原样经加载器装
  const renderers = createTestChatRenderers({
    open: createRecordingOpen().open,
    config: createMemoryConfig(),
  });
  await renderers.install({
    id: BUILTIN_PLUGIN_ID,
    kind: 'system',
    module: { inject: ['chatRenderers'], apply: (ctx) => ctx.chatRenderers.register(builtinEdit) },
  });
  const uninstall = await renderers.install({
    id: manifest.id,
    components: manifest.contributes.components.map(({ type }) => type),
    cardTypes: manifest.contributes.cardTypes,
    module: cardFixture,
  });
  return { ...renderers, uninstall };
}

describe('第三方夹具插件静态装上', () => {
  test('装上就替换 tool.edit 的显示；主人指定自带的就切回自带的', async () => {
    const { registry } = await setUp();
    const item = editItem('seq:1', 'a.ts');

    render(
      <>
        <ChatItemSlot
          scope={registry.createScope()}
          item={item}
          session={SESSION}
          isStreaming
          isExpanded={false}
          actions={itemActions}
        />
        <ChatItemSlot
          scope={registry.createScope({ preferences: { 'tool.edit': BUILTIN_ID } })}
          item={item}
          session={SESSION}
          isStreaming
          isExpanded={false}
          actions={itemActions}
        />
      </>,
    );

    await expect.element(page.getByText('夹具 diff：/fixture/a.ts')).toBeVisible();
    await expect.element(page.getByText(BUILTIN_TEXT)).toBeVisible();
  });

  test('它画某一条时抛错，只有这一条换成自带的并标出来，别的条目照常', async () => {
    const { registry } = await setUp();
    const scope = registry.createScope();
    const slot = (item: ChatItem) => (
      <ChatItemSlot
        key={item.id}
        scope={scope}
        item={item}
        session={SESSION}
        isStreaming={false}
        isExpanded={false}
        actions={itemActions}
      />
    );

    render(
      <>
        {slot(editItem('seq:1', `bad${FAULTY_FILE_SUFFIX}`))}
        {slot(editItem('seq:2', 'good.ts'))}
      </>,
    );

    await expect.element(page.getByText(BUILTIN_TEXT)).toBeVisible();
    await expect
      .element(page.getByText(`alice.test-cards/edit 出错了，已换用 ${BUILTIN_ID} 显示`))
      .toBeVisible();
    await expect.element(page.getByText('夹具 diff：/fixture/good.ts')).toBeVisible();
  });

  test('同一张卡里出错 3 次就停用它，这张卡的别的条目也换成自带的；没人认的条目用兜底', async () => {
    const { registry } = await setUp();
    const scope = registry.createScope();
    const bad = ['seq:1', 'seq:2', 'seq:3'].map((id) => editItem(id, `${id}${FAULTY_FILE_SUFFIX}`));
    const good = editItem('seq:4', 'good.ts');
    const unknown: ChatItem = {
      id: 'seq:5',
      kind: 'message.assistant',
      provider: 'claude',
      turnId: 't1',
      at: good.at,
      position: { epoch: 'e1', seqStart: 5, seqEnd: 5 },
      data: { text: '回复' },
    };

    render(
      <>
        {[...bad, good, unknown].map((item) => (
          <ChatItemSlot
            key={item.id}
            scope={scope}
            item={item}
            session={SESSION}
            isStreaming={false}
            isExpanded={false}
            actions={itemActions}
          />
        ))}
      </>,
    );

    await expect.element(page.getByText(`${FALLBACK_TEXT} message.assistant`)).toBeVisible();
    await expect.poll(() => page.getByText(BUILTIN_TEXT).elements().length).toBe(4);
    expect(page.getByText('夹具 diff：/fixture/good.ts').elements()).toHaveLength(0);
  });

  test('请求渲染器拿到框架给的 answer；工具栏按钮拿到 insertText；卸掉插件登记跟着撤掉', async () => {
    const { registry, uninstall } = await setUp();
    const scope = registry.createScope();
    const answer = vi.fn<PendingRequestActions['answer']>();
    const insertText = vi.fn<(text: string) => void>();
    const request: PermissionRequest = {
      id: 'p1',
      provider: 'claude',
      name: 'FixtureQuestion',
      kind: 'question',
      title: '要继续吗',
    };

    render(
      <>
        <PendingRequestSlot
          scope={scope}
          request={request}
          session={SESSION}
          actions={requestActions(answer)}
        />
        <ComposerControls
          scope={scope}
          slot={TOOLBAR}
          session={SESSION}
          draftText={EMPTY_DRAFT}
          choice={null}
          isSwitchStaged={false}
          providers={null}
          recallChoice={() => null}
          recallCli={() => null}
          actions={{ insertText, setChoice: vi.fn<(choice: ProviderChoice) => void>() }}
        />
      </>,
    );
    await page.getByRole('button', { name: '回答「是」' }).click();
    await page.getByRole('button', { name: '插入模板' }).click();

    expect(answer).toHaveBeenCalledWith(ANSWER);
    expect(insertText).toHaveBeenCalledWith('请按下面的模板回答：');
    await act(() => uninstall());
    await expect.element(page.getByText(`${FALLBACK_TEXT} request.question`)).toBeVisible();
    expect(page.getByRole('button', { name: '插入模板' }).elements()).toHaveLength(0);
  });
});
