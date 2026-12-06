import '@openatelier/ui/theme.css';
import {
  CHAT_DATA_VERSION,
  defineChatRenderer,
  workspaceSchema,
  type ChatItem,
  type ChatSessionInfo,
  type Conversation,
  type ModelHandle,
  type PermissionRequest,
  type ProviderInfo,
  type Workspace,
  type WorkspaceId,
} from '@openatelier/sdk';
import { createTestChatRenderers, createTestModel } from '@openatelier/testkit';
import {
  chatItemView,
  darkTheme,
  LocaleProvider,
  pendingRequestView,
  StandaloneShortcutScope,
  type ChatItemViewProps,
  type PendingRequestViewProps,
} from '@openatelier/ui';
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, onTestFinished, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { components } from '../components.ts';
import { choiceControls } from '../controls/choice-controls.tsx';
import { chatModel } from '../models/chat.ts';
import {
  agentOf,
  conversationOf,
  providersOf,
  replyItem,
  TEST_AGENT_ID,
  TEST_HOST,
  toolItem,
  userItem,
} from '../models/chat-test-data.ts';
import {
  createFakeAgents,
  createFakeConversations,
  createFakeHosts,
  createFakeWorkspaces,
  onlineConnection,
  QUEUED,
} from '../models/chat-test-services.ts';
import { ChatComposer } from './chat-composer.tsx';
import { ChatView } from './chat-view.tsx';

const LOCALE = 'zh-CN';
const CARD = { width: 420, height: 560, cols: 14, rows: 18 };
const PLATFORM = { has: () => false };
const ALLOW = '允许';
const REQUEST: PermissionRequest = { id: 'req-1', provider: 'claude', name: 'Bash', kind: 'tool' };
const MANY_TURNS = 60;

// 测试用的渲染器：条目写出种类和文字，请求给一个「允许」按钮
function ItemText(props: ChatItemViewProps): ReactNode {
  const { item } = props;
  const text = 'text' in item.data ? item.data.text : item.kind;
  return <div>{text}</div>;
}

function RequestButton(props: PendingRequestViewProps): ReactNode {
  return <button onClick={() => props.actions.approve()}>{ALLOW}</button>;
}

type FakeAgentOptions = Parameters<typeof createFakeAgents>[0];

async function showChat(
  conversation: Conversation,
  options: {
    readonly isReadOnly?: boolean;
    readonly providers?: ProviderInfo[];
    readonly failures?: FakeAgentOptions['failures'];
  } = {},
) {
  const renderers = createTestChatRenderers();
  renderers.registry.register(
    defineChatRenderer({
      id: 'test.renderers/item',
      match: { kind: '*', versions: [CHAT_DATA_VERSION] },
      view: { web: chatItemView(ItemText) },
    }),
  );
  renderers.registry.register(
    defineChatRenderer({
      id: 'test.renderers/request',
      match: { kind: 'request.*', versions: [CHAT_DATA_VERSION] },
      view: { web: pendingRequestView(RequestButton) },
    }),
  );
  choiceControls.forEach((control) => renderers.registry.addComposerControl(control));
  const conversations = createFakeConversations(conversation);
  const hosts = createFakeHosts(onlineConnection());
  const agents = createFakeAgents({
    listProviders: { providers: options.providers ?? providersOf() },
    failures: options.failures ?? {},
  });
  const model = await createTestModel(
    chatModel,
    { hostId: TEST_HOST, agentId: TEST_AGENT_ID },
    {
      conversations: conversations.service,
      hosts: hosts.hosts,
      agents: agents.proxy,
      workspaces: createFakeWorkspaces(),
      chatRenderers: renderers.registry,
    },
  );
  model.activate();
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.body.appendChild(document.createElement('div'));
  container.style.height = `${CARD.height}px`;
  container.style.width = `${CARD.width}px`;
  const root = createRoot(container);
  act(() =>
    root.render(
      inCard(
        <ChatView
          model={model}
          size={CARD}
          isFocused
          isActive
          isReadOnly={options.isReadOnly ?? false}
          theme={darkTheme}
          platform={PLATFORM}
        />,
        model,
      ),
    ),
  );
  onTestFinished(async () => {
    act(() => root.unmount());
    container.remove();
    await model.dispose();
  });
  return { container, conversations, hosts, agents, model };
}

// 按协议的 schema 造：协议给目录加字段时这里跟着认
const WORKSPACES: readonly Workspace[] = [
  workspaceSchema.parse({ id: 'ws-a', path: '/repo/alpha', name: 'alpha', kind: 'project' }),
  workspaceSchema.parse({ id: 'ws-b', path: '/repo/beta', name: 'beta', kind: 'project' }),
];
const SESSION: ChatSessionInfo = {
  hostId: TEST_HOST,
  agentId: TEST_AGENT_ID,
  cli: 'claude',
  model: 'opus',
  cwd: null,
  isDraft: true,
};
const noop = () => undefined;
const COMPOSER_DEFAULTS = {
  draftText: '',
  choice: null,
  providers: null,
  isRunning: false,
  hasPending: false,
  isDisabled: false,
  sentTexts: [],
  queue: null,
  switchTarget: null,
  error: null,
  onTextChange: noop,
  onSend: noop,
  onStop: noop,
  onChoice: noop,
  onCancelSwitch: noop,
  onEditQueued: noop,
  onPromoteQueued: noop,
  onCancelQueued: noop,
} as const;

const MAC_KEYBOARD = { platform: 'mac', overrides: {} } as const;
const CONTENT_LAYER = 'content';
const CHAT_SHORTCUTS = components.find((each) => each.id === chatModel.type)?.shortcuts ?? [];
// 单独画输入区时没有模型：对话卡的快捷键都交给视图，用不到它
const NO_MODEL: ModelHandle = {
  id: 'tab-1',
  type: chatModel.type,
  getState: () => ({}),
  subscribe: () => () => undefined,
  dispatch: () => Promise.reject(new Error('这个用例没有模型')),
};

// 对话卡在外壳里是一个页签：语言、它声明的快捷键都由外壳给，这里照样给上
function inCard(child: ReactNode, model: ModelHandle = NO_MODEL): ReactNode {
  return (
    <LocaleProvider locale={LOCALE}>
      <StandaloneShortcutScope
        keyboard={MAC_KEYBOARD}
        owner={chatModel.type}
        layer={CONTENT_LAYER}
        shortcuts={CHAT_SHORTCUTS}
        model={model}
        onError={noop}
      >
        {child}
      </StandaloneShortcutScope>
    </LocaleProvider>
  );
}

// 单独画一段界面（不经模型），可以换掉重画；用例结束时卸掉
function showElement(element: ReactNode) {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  act(() => root.render(inCard(element)));
  onTestFinished(() => {
    act(() => root.unmount());
    container.remove();
  });
  return { rerender: (next: ReactNode) => root.render(inCard(next)) };
}

function liveWith(items: readonly ChatItem[], patch: Partial<Conversation> = {}): Conversation {
  const window = { ...conversationOf().window, items };
  return conversationOf({ agent: agentOf(), window, ...patch });
}

function input() {
  return page.getByRole('textbox', { name: /说说要做什么|接着聊|也可以直接说/u });
}

function distanceToBottom(element: Element): number {
  return element.scrollHeight - element.scrollTop - element.clientHeight;
}

function renameBox() {
  return page.getByRole('textbox', { name: '重命名' });
}

const AGENT_REF = { hostId: TEST_HOST, agentId: TEST_AGENT_ID };

describe('新对话（草稿）', () => {
  test('中间一句「要做点什么？」，下面一句草稿提示；选择器显示 CLI · 模型，弹层里三列，选 Codex 改草稿', async () => {
    const draft = conversationOf({ phase: 'draft' });
    const { conversations } = await showChat(draft);
    await expect.element(page.getByText('要做点什么？')).toBeVisible();
    await expect.element(page.getByText('发出第一条，这个对话才出现在对话树里')).toBeVisible();
    const picker = page.getByRole('button', { name: 'CLI 和模型' });
    await expect.element(picker).toHaveTextContent('Claude Code · Opus');
    await picker.click();
    await expect
      .element(page.getByRole('group', { name: '供应商' }).getByText('官方'))
      .toBeVisible();
    await page.getByRole('menuitemradio', { name: 'Codex' }).click();
    expect(conversations.drafts.at(-1)).toMatchObject({
      choice: { provider: 'codex', model: 'gpt' },
    });
  });

  test('模式里危险的那档字是红的，选上后按钮也是红的', async () => {
    const draft = conversationOf({
      phase: 'draft',
      draft: {
        text: '',
        images: [],
        workspaceId: null,
        choice: { provider: 'claude', model: 'opus', modeId: 'default' },
      },
    });
    const { conversations } = await showChat(draft);
    await page.getByRole('button', { name: '模式' }).click();
    const bypass = page.getByRole('menuitemradio', { name: '跳过所有权限' });
    const normal = page.getByRole('menuitemradio', { name: '默认权限' });
    await expect
      .poll(() => getComputedStyle(bypass.element()).color)
      .not.toBe(getComputedStyle(normal.element()).color);
    await bypass.click();
    expect(conversations.drafts.at(-1)).toMatchObject({ choice: { modeId: 'bypassPermissions' } });
  });
});

describe('选择器和提示', () => {
  test('没装、没登录的 CLI 照样列出，变灰写「用不了」', async () => {
    const providers = providersOf({ codex: { status: 'unavailable', error: '没装 codex' } });
    await showChat(conversationOf({ phase: 'draft' }), { providers });
    await page.getByRole('button', { name: 'CLI 和模型' }).click();
    const codex = page.getByRole('menuitemradio', { name: /Codex/u });
    await expect.element(codex).toBeDisabled();
    await expect.element(codex.getByText('用不了')).toBeVisible();
  });

  test('对话里暂存了换 CLI：输入框上方蓝色提示写清换成什么，点「取消」撤掉', async () => {
    const staged = liveWith([userItem(1), replyItem(2)], {
      stagedSwitch: { provider: 'codex', model: 'gpt' },
    });
    const { conversations } = await showChat(staged);
    await expect.element(page.getByText(/下一条消息换成 Codex · GPT/u)).toBeVisible();
    await page.getByRole('button', { name: '取消' }).click();
    expect(conversations.switches).toEqual([null]);
  });

  test('建不出来：输入框上方红字写原因和「重试」，点「重试」再发一次；输入框空着时发送键是灰的', async () => {
    const draft = conversationOf({ phase: 'draft' });
    const { conversations } = await showChat(draft);
    await expect.element(page.getByRole('button', { name: '发送' })).toBeDisabled();
    conversations.failSendWith(new Error('CLI 没登录'));
    await userEvent.click(input());
    await userEvent.keyboard('修个缺陷{Enter}');
    await expect.element(page.getByRole('alert').getByText('没建出来：CLI 没登录')).toBeVisible();
    await expect.element(input()).toHaveValue('修个缺陷');
    await page.getByRole('button', { name: '重试' }).click();
    await expect.poll(() => conversations.sends).toHaveLength(2);
  });
});

describe('位置', () => {
  test('草稿时位置是下拉：没放项目时写「不放项目」，列出目录，选了交出去，也能选回不放项目；对话里只显示，悬停写不能换', async () => {
    const onWorkspace = vi.fn<(workspaceId: WorkspaceId | null) => void>();
    const scope = createTestChatRenderers().registry.createScope();
    const composer = (isDraft: boolean) => (
      <ChatComposer
        {...COMPOSER_DEFAULTS}
        scope={scope}
        session={{ ...SESSION, isDraft }}
        workspaces={WORKSPACES}
        workspaceId={null}
        onWorkspace={onWorkspace}
      />
    );
    const shown = showElement(composer(true));
    await expect.element(page.getByRole('button', { name: '位置' })).toHaveTextContent('不放项目');
    await page.getByRole('button', { name: '位置' }).click();
    await page.getByRole('menuitemradio', { name: 'beta' }).click();
    expect(onWorkspace).toHaveBeenCalledWith(WORKSPACES[1]?.id);
    await page.getByRole('button', { name: '位置' }).click();
    await page.getByRole('menuitemradio', { name: '不放项目' }).click();
    expect(onWorkspace).toHaveBeenLastCalledWith(null);
    act(() => shown.rerender(composer(false)));
    await expect.element(page.getByTitle('对话开始后不能换位置')).toBeVisible();
    await expect.element(page.getByRole('button', { name: '位置' })).not.toBeInTheDocument();
  });
});

describe('时间线', () => {
  test('一轮里连续的工具调用合成一行，点开看每一步；每轮底下「复制这一轮」把回复写进剪贴板', async () => {
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    onTestFinished(() => writeText.mockRestore());
    await showChat(
      liveWith([userItem(1), toolItem(2, 'read'), toolItem(3, 'shell'), replyItem(4, '改好了')]),
    );
    const group = page.getByRole('button', { name: /读了 1 个文件 · 跑了 1 条命令/u });
    await expect.element(group).toBeVisible();
    await expect.element(page.getByText('tool.read')).not.toBeInTheDocument();
    await group.click();
    await expect.element(page.getByText('tool.read')).toBeVisible();
    await page.getByRole('button', { name: '复制这一轮' }).click();
    expect(writeText).toHaveBeenCalledWith('改好了');
  });

  test('滚到顶自动往上翻；不在底部时右下角「回到最新」，点了回到底部；滚动条照统一规则', async () => {
    const items = Array.from({ length: MANY_TURNS }, (_, index) =>
      index % 2 === 0 ? userItem(index + 1) : replyItem(index + 1),
    );
    const window = { ...conversationOf().window, items, hasOlder: true };
    const { conversations } = await showChat(conversationOf({ agent: agentOf(), window }));
    const timeline = page.getByTestId('chat-timeline');
    await expect.poll(() => timeline.element().scrollTop).toBeGreaterThan(0);
    timeline.element().scrollTop = 0;
    await expect.poll(() => conversations.olderLoads()).toBe(1);
    const toBottom = page.getByRole('button', { name: '回到最新' });
    await toBottom.click();
    await expect.element(toBottom).not.toBeInTheDocument();
    // 贴底要等新露出来的那几行量完：点下去那一刻列表高度还是按估计值算的，量到真高度才贴得住
    await expect.poll(() => distanceToBottom(timeline.element())).toBeLessThanOrEqual(1);
    expect(getComputedStyle(timeline.element()).scrollbarWidth).toBe('thin');
  });
  test('往上翻进来更早的以后，看着的那一条不跳', async () => {
    const recent = Array.from({ length: MANY_TURNS }, (_, index) =>
      index % 2 === 0 ? userItem(index + 100) : replyItem(index + 100),
    );
    const window = { ...conversationOf().window, items: recent, hasOlder: true };
    const { conversations } = await showChat(conversationOf({ agent: agentOf(), window }));
    const timeline = page.getByTestId('chat-timeline');
    await expect.poll(() => timeline.element().scrollTop).toBeGreaterThan(0);
    timeline.element().scrollTop = 0;
    await expect.poll(() => conversations.olderLoads()).toBe(1);
    const anchor = page.getByText('问题 100');
    const topBefore = anchor.element().getBoundingClientRect().top;
    const older = Array.from({ length: 20 }, (_, index) => replyItem(index + 1, `更早的 ${index}`));
    act(() => conversations.push({ window: { ...window, items: [...older, ...recent] } }));
    await expect
      .poll(() => anchor.element().getBoundingClientRect().top)
      .toBeCloseTo(topBefore, -1);
  });

  test('自己刚发、还没回声的消息下面写「发送中…」', async () => {
    const local = {
      id: 'local:m-1',
      kind: 'message.user' as const,
      at: '2026-12-05T12:00:00Z',
      position: null,
      data: { text: '刚发的', messageId: 'm-1' },
      delivery: 'sending' as const,
    };
    const window = { ...conversationOf().window, items: [userItem(1), replyItem(2), local] };
    await showChat(conversationOf({ agent: agentOf(), window }));
    await expect.element(page.getByText('刚发的')).toBeVisible();
    await expect.element(page.getByText('发送中…')).toBeVisible();
  });
});

describe('要你处理的', () => {
  test('请求停在输入框上方，末尾写「等你在下面处理…」，下面那行写直接发消息就是拒绝；点了交给后台', async () => {
    const agent = agentOf({ status: 'running', pendingPermissions: [REQUEST] });
    const { agents } = await showChat(liveWith([userItem(1)], { agent }));
    const dock = page.getByTestId('chat-dock');
    await expect.element(page.getByText('等你在下面处理…')).toBeVisible();
    await expect.element(page.getByText('直接发消息 = 拒绝上面的请求，按你说的来')).toBeVisible();
    await dock.getByRole('button', { name: ALLOW }).click();
    await expect
      .poll(() => agents.calls.filter((call) => call.method === 'respond'))
      .toHaveLength(1);
  });
});

describe('输入区', () => {
  test('运行中：⌃↩ 排队、↩ 插话；空着时发送键变成停止，Esc 停止且不往外传', async () => {
    const running = liveWith([userItem(1)], { agent: agentOf({ status: 'running' }) });
    const { conversations, agents } = await showChat(running);
    await expect.element(page.getByText('↩ 插话 · ⌃↩ 排队 · Esc 停止')).toBeVisible();
    await userEvent.click(input());
    await userEvent.keyboard('排到后面');
    await userEvent.keyboard('{Control>}{Enter}{/Control}');
    await expect.poll(() => conversations.sends).toEqual(['queue']);
    await expect.element(input()).toHaveValue('');
    await expect.element(page.getByRole('button', { name: '停止' }).first()).toBeVisible();
    // 卡片放大时外壳在外面听 Esc：处理过的不该再传到外面
    let hasEscapeReachedOutside = false;
    const listener = (event: KeyboardEvent) => {
      hasEscapeReachedOutside ||= event.key === 'Escape';
    };
    document.addEventListener('keydown', listener);
    onTestFinished(() => document.removeEventListener('keydown', listener));
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => agents.calls.map((call) => call.method)).toContain('cancel');
    expect(hasEscapeReachedOutside).toBe(false);
  });

  test('输入框空着按 ↑ 翻出上一条自己发的；⚙ 弹出一句「后面再定」，Esc 关弹层', async () => {
    await showChat(
      liveWith([userItem(1, '第一句'), replyItem(2), userItem(3, '第二句'), replyItem(4)]),
    );
    await userEvent.click(input());
    await userEvent.keyboard('{ArrowUp}');
    await expect.element(input()).toHaveValue('第二句');
    await page.getByRole('button', { name: '这个对话的配置' }).click();
    await expect.element(page.getByText('这个对话的配置后面再定')).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await expect.element(page.getByText('这个对话的配置后面再定')).not.toBeInTheDocument();
  });

  test('只读的页面上能看不能发：输入框和发送键都禁掉', async () => {
    await showChat(liveWith([userItem(1), replyItem(2)]), { isReadOnly: true });
    await expect.element(input()).toBeDisabled();
    await expect.element(page.getByRole('button', { name: '发送' })).toBeDisabled();
  });
});

describe('状态', () => {
  test('连不上后台：红条写几秒后重试和「立即重试」，时间线变暗；在连时写连接中', async () => {
    const { hosts } = await showChat(liveWith([userItem(1), replyItem(2)]));
    act(() => hosts.set({ state: 'offline', nextRetryAt: Date.now() + 5000 }));
    await expect.element(page.getByText(/连不上后台 · \d 秒后重试/u)).toBeVisible();
    await page.getByRole('button', { name: '立即重试' }).click();
    expect(hosts.retried).toEqual(['ws://host-1.test/ws']);
    await expect.element(input()).toBeDisabled();
    act(() => hosts.set({ state: 'connecting', nextRetryAt: null }));
    await expect.element(page.getByText('连接中…')).toBeVisible();
  });

  test('对话服务还在启动写「对话服务启动中…」；对话在后台不存在写「这个对话不在了」', async () => {
    const { hosts, conversations } = await showChat(liveWith([userItem(1)]));
    act(() => hosts.set({ services: { agents: { available: false, reason: 'starting' } } }));
    await expect.element(page.getByText('对话服务启动中…')).toBeVisible();
    act(() => hosts.set({ services: { agents: { available: true } } }));
    act(() => conversations.push({ phase: 'missing', agent: null }));
    await expect.element(page.getByText('这个对话不在了')).toBeVisible();
  });

  test('归档的对话：头下面一条「已归档 · 只能看」，没有输入框；点右边的「恢复」调后台', async () => {
    const archived = liveWith([userItem(1), replyItem(2)], {
      agent: agentOf({ archivedAt: '2026-12-05T13:00:00Z' }),
    });
    const { agents } = await showChat(archived);
    await expect.element(page.getByText('已归档 · 只能看')).toBeVisible();
    await expect.element(input()).not.toBeInTheDocument();
    await page.getByRole('button', { name: '恢复' }).click();
    expect(agents.calls).toContainEqual({ method: 'unarchive', input: AGENT_REF });
  });
});

describe('改名、改模型和排队的每一条', () => {
  test('对话里换模型被后台拒了：输入框上方写原因，不给「重试」（重试只给发送失败）', async () => {
    await showChat(liveWith([userItem(1)]), {
      failures: { applyConfig: new Error('对话在别处换了 CLI') },
    });
    await page.getByRole('button', { name: 'CLI 和模型' }).click();
    await page
      .getByRole('group', { name: '模型' })
      .getByRole('menuitemradio', { name: /Haiku/u })
      .click();
    await expect.element(page.getByRole('alert').getByText('对话在别处换了 CLI')).toBeVisible();
    await expect.element(page.getByRole('button', { name: '重试' })).not.toBeInTheDocument();
  });

  test('菜单的「重命名」：卡顶出一个输入框带着现在的标题，↩ 去掉首尾空白交给后台；Esc 不改', async () => {
    const { model, agents } = await showChat(liveWith([userItem(1)]));
    await act(async () => {
      await model.dispatch('startRename', {});
    });
    await expect.element(renameBox()).toHaveValue('修复登录页闪烁');
    await userEvent.fill(renameBox(), '  登录页不闪了  ');
    await userEvent.keyboard('{Enter}');
    expect(agents.calls).toContainEqual({
      method: 'rename',
      input: { ...AGENT_REF, title: '登录页不闪了' },
    });
    await expect.element(renameBox()).not.toBeInTheDocument();
    await act(async () => {
      await model.dispatch('startRename', {});
    });
    await userEvent.fill(renameBox(), '不要这个名字');
    await userEvent.keyboard('{Escape}');
    await expect.element(renameBox()).not.toBeInTheDocument();
    expect(agents.calls.filter((call) => call.method === 'rename')).toHaveLength(1);
  });

  test('排队的每一条：「编辑」撤回来接在输入框已有的字后面，「立即发」插进这一轮，「取消」只撤回', async () => {
    const running = liveWith([userItem(1)], {
      agent: agentOf({ status: 'running' }),
      queue: { held: false, items: [QUEUED] },
    });
    const { agents } = await showChat(running);
    await expect.element(page.getByText('排队的消息（1）· 这一轮跑完按顺序发')).toBeVisible();
    await userEvent.click(input());
    await userEvent.keyboard('先写的');
    await page.getByRole('button', { name: '编辑' }).click();
    await expect.element(input()).toHaveValue('先写的\n排着的那条');
    await page.getByRole('button', { name: '立即发' }).click();
    await page.getByRole('button', { name: '取消' }).click();
    await expect
      .poll(() => agents.calls.filter((call) => call.method !== 'listProviders'))
      .toEqual([
        { method: 'withdrawQueued', input: { ...AGENT_REF, messageId: QUEUED.id } },
        {
          method: 'promoteQueued',
          input: { ...AGENT_REF, messageId: QUEUED.id, activeTurnBehavior: 'steer' },
        },
        { method: 'withdrawQueued', input: { ...AGENT_REF, messageId: QUEUED.id } },
      ]);
  });
});
