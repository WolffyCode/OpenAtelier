import '@openatelier/ui/theme.css';
import {
  AGENT_SCENE,
  CHAT_DATA_VERSION,
  FONT_SIZE_LIMITS,
  MAX_INLINE_ATTACHMENT_BYTES,
  defineChatRenderer,
  workspaceSchema,
  type Agent,
  type ChatItem,
  type Conversation,
  type ModelHandle,
  type PermissionRequest,
  type ProviderInfo,
  type Workspace,
} from '@openatelier/sdk';
import {
  createMemoryConfig,
  createRecordingClipboard,
  createRecordingFilePicker,
  createRecordingOpen,
  createTestAppearance,
  createTestChatRenderers,
  createTestModel,
} from '@openatelier/testkit';
import {
  chatItemView,
  themeTokens,
  LocaleProvider,
  pendingRequestView,
  requestKeyProps,
  StandaloneShortcutScope,
  type ChatItemViewProps,
  type PendingRequestViewProps,
} from '@openatelier/ui';
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, onTestFinished, test, vi } from 'vitest';
import { page, userEvent, type Locator } from 'vitest/browser';
import { components } from '../components.ts';
import { choiceControls } from '../controls/choice-controls.tsx';
import { chatModel } from '../models/chat.ts';
import {
  agentOf,
  conversationOf,
  customSupplierOf,
  FORKED_AGENT_ID,
  localItem,
  providersOf,
  replyItem,
  TEST_AGENT_ID,
  TEST_HOME,
  TEST_HOST,
  toolItem,
  userItem,
} from '../models/chat-test-data.ts';
import {
  createFakeAgents,
  createFakeConversations,
  createFakeFs,
  createFakeHosts,
  createFakeWorkspaces,
  onlineConnection,
  QUEUED,
} from '../models/chat-test-services.ts';
import { ChatView } from './chat-view.tsx';
import turnStyles from './turn-tools.module.css';

const LOCALE = 'zh-CN';
const CARD = { width: 420, height: 560, cols: 14, rows: 18 };
const PLATFORM = { has: () => false };
const ALLOW = '允许';
// 按协议的 schema 造：协议给目录加字段时这里跟着认
const WORKSPACES: readonly Workspace[] = [
  { id: 'ws-a', path: `${TEST_HOME}/code/alpha`, name: 'alpha', kind: 'project' },
  { id: 'ws-b', path: `${TEST_HOME}/code/beta`, name: 'beta', kind: 'project' },
  { id: 'ws-c', path: `${TEST_HOME}/notes`, name: 'notes', kind: 'project' },
  { id: 'ws-p', path: `${TEST_HOME}/private/chat-1`, name: 'chat-1', kind: 'private' },
].map((workspace) => workspaceSchema.parse(workspace));
const REQUEST: PermissionRequest = { id: 'req-1', provider: 'claude', name: 'Bash', kind: 'tool' };
const MANY_TURNS = 60;
const WIDE_CARD = 800;
const ROOMY_CARD = 900;
// 窄卡里收着的小横条最宽不过这么多（展开后最窄 10px）
const THIN_BAR_PX = 6;
// 打开对话时自己发的只读请求：取 CLI 列表、先取命令表
const OPENING_READS: readonly string[] = ['listProviders', 'listCommands'];
const WIDE_WINDOW_HEIGHT = 900;
// Vitest 浏览器模式默认的窗口大小，放不下四栏
const NARROW_WINDOW = { width: 414, height: 896 };
// 请求卡出来的时刻（用例自己拨的钟），和多久以后才接键
const ARRIVED_AT = 10_000;
const REQUEST_GUARD_MS = 400;

// 测试用的渲染器：条目写出种类和文字，请求给一个「允许」按钮
function ItemText(props: ChatItemViewProps): ReactNode {
  const { item } = props;
  const text = 'text' in item.data ? item.data.text : item.kind;
  return <div>{text}</div>;
}

function RequestButton(props: PendingRequestViewProps): ReactNode {
  return (
    <button onClick={() => props.actions.approve()} {...requestKeyProps('Enter')}>
      {ALLOW}
    </button>
  );
}

type FakeAgentOptions = Parameters<typeof createFakeAgents>[0];

async function showChat(
  conversation: Conversation,
  options: {
    readonly isReadOnly?: boolean;
    readonly providers?: ProviderInfo[];
    readonly failures?: FakeAgentOptions['failures'];
    readonly width?: number;
    readonly pickedPath?: string;
    readonly withdrawQueued?: Parameters<typeof createFakeAgents>[0]['withdrawQueued'];
    /** 这台 host 上最近建的对话：换 CLI 时按它们回到上次用的。 */
    readonly recentAgents?: readonly Agent[];
    /** 条目用哪个渲染器画；不给就是只写种类和文字的那个。 */
    readonly itemView?: (props: ChatItemViewProps) => ReactNode;
    /** 访达侧栏的个人收藏；不给是只有主目录。 */
    readonly favorites?: Parameters<typeof createFakeFs>[0];
  } = {},
) {
  const renderers = createTestChatRenderers();
  renderers.registry.register(
    defineChatRenderer({
      id: 'test.renderers/item',
      match: { kind: '*', versions: [CHAT_DATA_VERSION] },
      view: { web: chatItemView(options.itemView ?? ItemText) },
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
  const conversations = createFakeConversations(conversation, options.recentAgents);
  const hosts = createFakeHosts(onlineConnection());
  const agents = createFakeAgents({
    listProviders: { providers: options.providers ?? providersOf() },
    failures: options.failures ?? {},
    ...(options.withdrawQueued === undefined ? {} : { withdrawQueued: options.withdrawQueued }),
  });
  const opened = createRecordingOpen();
  const picked =
    options.pickedPath === undefined ? null : { hostId: TEST_HOST, paths: [options.pickedPath] };
  const filePicker = createRecordingFilePicker(picked);
  const clipboard = createRecordingClipboard();
  const model = await createTestModel(
    chatModel,
    { hostId: TEST_HOST, agentId: TEST_AGENT_ID },
    {
      conversations: conversations.service,
      hosts: hosts.hosts,
      agents: agents.proxy,
      workspaces: createFakeWorkspaces(WORKSPACES),
      fs: createFakeFs(options.favorites),
      chatRenderers: renderers.registry,
      filePicker: filePicker.filePicker,
      open: opened.open,
      clipboard: clipboard.clipboard,
    },
  );
  model.activate();
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.body.appendChild(document.createElement('div'));
  container.style.height = `${CARD.height}px`;
  container.style.width = `${options.width ?? CARD.width}px`;
  if (options.width !== undefined) {
    await page.viewport(options.width, WIDE_WINDOW_HEIGHT);
    onTestFinished(() => page.viewport(NARROW_WINDOW.width, NARROW_WINDOW.height));
  }
  const view = (
    <ChatView
      model={model}
      size={CARD}
      isFocused
      isActive
      isReadOnly={options.isReadOnly ?? false}
      theme={themeTokens}
      platform={PLATFORM}
    />
  );
  let root = createRoot(container);
  act(() => root.render(inCard(view, model)));
  // 外壳把页签挪走再挪回来时，同一个模型的视图卸掉再画一遍
  const remount = () => {
    act(() => root.unmount());
    root = createRoot(container);
    act(() => root.render(inCard(view, model)));
  };
  onTestFinished(async () => {
    act(() => root.unmount());
    container.remove();
    await model.dispose();
  });
  return { container, conversations, hosts, agents, model, opened, filePicker, clipboard, remount };
}

const noop = () => undefined;

const MAC_KEYBOARD = { platform: 'mac', overrides: {} } as const;
const CONTENT_LAYER = 'content';
const CHAT_SHORTCUTS = components.find((each) => each.id === chatModel.type)?.shortcuts ?? [];
// agent对话框在外壳里是一个页签：语言、它声明的快捷键都由外壳给，这里照样给上
function inCard(child: ReactNode, model: ModelHandle): ReactNode {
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
  return page.getByRole('textbox', { name: '对话的名字' });
}

const AGENT_REF = { hostId: TEST_HOST, agentId: TEST_AGENT_ID };

const DRAFT = { text: '', images: [], attachments: [], workspaceId: null, choice: null };
const OPUS = { provider: 'claude', model: 'opus', thinkingOptionId: 'high', modeId: 'default' };

function draftWith(patch: Partial<Conversation['draft']> = {}): Conversation {
  return conversationOf({ phase: 'draft', draft: { ...DRAFT, choice: OPUS, ...patch } });
}

function segment(name: 'CLI' | '模型提供方' | '模型' | '强度') {
  return page.getByRole('group', { name: '模型和强度' }).getByTitle(name, { exact: true });
}

function optionIn(column: string, name: string | RegExp) {
  return page
    .getByRole('group', { name: column, exact: true })
    .getByRole('menuitemradio', { name });
}

describe('新对话（草稿）', () => {
  test('标题、输入框、开头在正中间；点开头把那句话放进输入框，不直接发', async () => {
    const draft = draftWith({ workspaceId: WORKSPACES[0]?.id ?? null });
    const { container, conversations } = await showChat(draft);
    await expect.element(page.getByRole('heading', { name: '要做点什么？' })).toBeVisible();
    await expect.element(page.getByText('↩ 发送 · ⇧↩ 换行')).toBeVisible();
    const card = container.getBoundingClientRect();
    const box = input().element().getBoundingClientRect();
    expect(box.bottom).toBeLessThan(card.top + card.height * 0.7);
    await page.getByRole('button', { name: '讲讲这个项目的结构' }).click();
    await expect.element(input()).toHaveValue('看看这个项目的结构，给我讲一遍');
    await expect.element(input()).toHaveFocus();
    expect(conversations.sends).toEqual([]);
    await expect
      .element(page.getByRole('button', { name: '讲讲这个项目的结构' }))
      .not.toBeInTheDocument();
  });

  test('外壳打开到它时焦点进输入框，只放一次；不放项目时不显示问项目的开头', async () => {
    const { model } = await showChat(draftWith());
    await expect.element(input()).not.toHaveFocus();
    await act(async () => {
      await model.dispatch('reveal', {
        target: { hostId: TEST_HOST, agentId: TEST_AGENT_ID },
        hints: null,
      });
    });
    await expect.element(input()).toHaveFocus();
    expect(model.getState().isInputWanted).toBe(false);
    await expect
      .element(page.getByRole('button', { name: '最近改了什么' }))
      .not.toBeInTheDocument();
  });

  test('发出第一条：输入框到底部，还是同一个；电脑和目录缩到下面，只显示', async () => {
    const draft = draftWith({ workspaceId: WORKSPACES[0]?.id ?? null });
    const { container, conversations } = await showChat(draft);
    const before = input().element();
    const topBefore = before.getBoundingClientRect().top;
    act(() =>
      conversations.push({
        phase: 'live',
        agent: agentOf({ cwd: WORKSPACES[0]?.path ?? '' }),
        window: { ...draft.window, items: [userItem(1)] },
      }),
    );
    await expect.element(page.getByTitle('对话开始后不能换位置')).toBeVisible();
    await expect.element(page.getByTitle('对话开始后不能换位置').getByText('alpha')).toBeVisible();
    expect(input().element()).toBe(before);
    await expect.poll(() => container.getAnimations({ subtree: true }).length).toBeGreaterThan(0);
    container.getAnimations({ subtree: true }).forEach((animation) => animation.cancel());
    expect(before.getBoundingClientRect().top).toBeGreaterThan(topBefore);
  });

  test('模式里危险的那档字是红的，选上后按钮也是红的', async () => {
    const { conversations } = await showChat(draftWith());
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

describe('选模型和强度', () => {
  test('一个按钮四段；点 CLI 只是翻看，点模型才选定，选完不关，点外面才关', async () => {
    const { conversations } = await showChat(draftWith());
    await expect.element(segment('CLI')).toHaveTextContent('Claude Code');
    await expect.element(segment('模型')).toHaveTextContent('Opus');
    await expect.element(segment('强度')).toHaveTextContent('高');
    await segment('CLI').click();
    const draftsBefore = conversations.drafts.length;
    await optionIn('CLI', 'Codex').click();
    expect(conversations.drafts).toHaveLength(draftsBefore);
    // 卡窄，一次一栏：点一栏往里走一栏，顶上能返回
    await optionIn('模型提供方', /^官方/u).click();
    await optionIn('模型', /GPT/u).click();
    expect(conversations.drafts.at(-1)).toMatchObject({
      choice: { provider: 'codex', model: 'gpt' },
    });
    const picker = page.getByRole('dialog', { name: '模型和强度' });
    await expect.element(picker).toBeVisible();
    await userEvent.click(page.getByRole('heading', { name: '要做点什么？' }));
    await expect.element(picker).not.toBeInTheDocument();
  });

  test('模型提供方一栏列出自己配的：带说明；选它的模型就用它的 id，按钮上写它的名字', async () => {
    const providers = [...providersOf(), customSupplierOf()];
    const { conversations } = await showChat(draftWith(), { providers, width: WIDE_CARD });
    await segment('模型提供方').click();
    await expect
      .element(optionIn('模型提供方', /^官方/u).getByText('用它自己的登录'))
      .toBeVisible();
    await optionIn('模型提供方', /GLM 中转/u).click();
    await expect
      .element(optionIn('模型提供方', /GLM 中转/u).getByText('智谱 GLM，走中转'))
      .toBeVisible();
    await optionIn('模型', /GLM-5/u).click();
    expect(conversations.drafts.at(-1)).toMatchObject({
      choice: { provider: 'glm-relay', model: 'glm-5' },
    });
    await expect.element(segment('模型提供方')).toHaveTextContent('GLM 中转');
    await expect.element(segment('CLI')).toHaveTextContent('Claude Code');
  });

  test('点 CLI 回到它上次用的模型提供方：上次在 Claude Code 下用的是自己配的，就停在那个', async () => {
    const providers = [...providersOf(), customSupplierOf()];
    const recentAgents = [agentOf({ provider: 'glm-relay', model: 'glm-5' })];
    const onCodex = { provider: 'codex', model: 'gpt', thinkingOptionId: null };
    await showChat(draftWith({ choice: onCodex }), {
      providers,
      width: WIDE_CARD,
      recentAgents,
    });
    await segment('CLI').click();
    await optionIn('CLI', 'Claude Code').click();
    await expect.element(optionIn('模型提供方', /GLM 中转/u)).toBeChecked();
    await expect.element(optionIn('模型', /GLM-5/u)).toBeChecked();
  });

  test('对话用的模型提供方不在列表里了：按钮上写「找不到这个模型提供方」', async () => {
    const gone = { provider: 'glm-relay', model: 'glm-5', thinkingOptionId: null };
    await showChat(draftWith({ choice: gone }), { width: WIDE_CARD });
    await expect.element(segment('模型提供方')).toHaveTextContent('找不到这个模型提供方');
  });

  test('宽的卡里四栏一起出现，用线连着；↑↓ 翻看、↩ 选定；Esc 只关弹层', async () => {
    const { conversations, agents } = await showChat(draftWith(), { width: WIDE_CARD });
    await segment('强度').click();
    const picker = page.getByRole('dialog', { name: '模型和强度' });
    await expect.element(optionIn('CLI', 'Claude Code')).toBeChecked();
    await expect.element(optionIn('强度', /高/u)).toBeChecked();
    // 三段之间各一根亮线，带两个端点
    await expect.poll(() => picker.element().querySelectorAll('circle').length).toBe(6);
    await userEvent.keyboard('{ArrowUp}');
    await expect.element(optionIn('强度', /低/u)).toBeChecked();
    const draftsBefore = conversations.drafts.length;
    await userEvent.keyboard('{Enter}');
    expect(conversations.drafts).toHaveLength(draftsBefore + 1);
    expect(conversations.drafts.at(-1)).toMatchObject({ choice: { thinkingOptionId: 'low' } });
    await userEvent.keyboard('{Escape}');
    await expect.element(picker).not.toBeInTheDocument();
    expect(agents.calls.map((call) => call.method)).not.toContain('cancel');
  });

  test('弹层左边跟输入框对齐、比输入框窄，不被卡片裁掉，也不出窗口', async () => {
    await showChat(draftWith(), { width: WIDE_CARD });
    await segment('模型').click();
    const picker = page.getByRole('dialog', { name: '模型和强度' });
    await expect.element(picker).toBeVisible();
    // 出场动画带一点缩放，走完再量
    await Promise.all(
      picker
        .element()
        .getAnimations()
        .map((animation) => animation.finished),
    );
    const box = picker.element().getBoundingClientRect();
    const inputBox = document.querySelector('[data-chat-input]')?.getBoundingClientRect();
    // 主人 2026-12-06：跟输入框在一条竖线上，整体比输入框窄
    expect(Math.abs(box.left - (inputBox?.left ?? Number.NaN))).toBeLessThan(1);
    expect(box.width).toBeLessThan(inputBox?.width ?? 0);
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.top).toBeGreaterThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(window.innerWidth);
    const corner = document.elementFromPoint(box.right - 20, box.top + 20);
    expect(picker.element().contains(corner)).toBe(true);
  });

  test('没装、没登录的 CLI 照样列出，变灰写「用不了」，悬停写原因', async () => {
    const providers = providersOf({ codex: { status: 'unavailable', error: '没装 codex' } });
    await showChat(draftWith(), { providers });
    await segment('CLI').click();
    const codex = optionIn('CLI', /Codex/u);
    await expect.element(codex).toBeDisabled();
    await expect.element(codex.getByText('用不了')).toBeVisible();
    await expect.element(codex).toHaveAttribute('title', '没装 codex');
  });
});

describe('提示', () => {
  test('一个能用的 CLI 都没有：发不出去，字还在，下面写为什么', async () => {
    const unavailable = { status: 'unavailable', error: '没登录' } as const;
    const providers = providersOf({ claude: unavailable, codex: unavailable });
    const { conversations } = await showChat(draftWith({ choice: null }), { providers });
    await expect
      .element(page.getByText('没有能用的 CLI'))
      .toHaveAttribute('title', '没登录\n没登录');
    await expect.element(page.getByText('先装好并登录一个 CLI，才能发')).toBeVisible();
    await userEvent.click(input());
    await userEvent.keyboard('修个缺陷{Enter}');
    await expect.element(input()).toHaveValue('修个缺陷');
    await expect.element(page.getByRole('button', { name: '发送' })).toBeDisabled();
    expect(conversations.sends).toEqual([]);
  });

  test('对话里暂存了换 CLI：输入框上方蓝色提示写清换成什么，点「取消」撤掉', async () => {
    const staged = liveWith([userItem(1), replyItem(2)], {
      stagedSwitch: { provider: 'codex', model: 'gpt' },
    });
    const { conversations } = await showChat(staged);
    await expect.element(page.getByText(/下一条消息换成 Codex · GPT/u)).toBeVisible();
    await expect.element(segment('模型')).toHaveTextContent('GPT');
    await page.getByRole('button', { name: '取消' }).click();
    expect(conversations.switches).toEqual([null]);
  });

  test('建不出来：输入框上方红字写原因和「重试」，点「重试」再发一次；输入框空着时发送键是灰的', async () => {
    const { conversations } = await showChat(draftWith());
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

describe('电脑和目录', () => {
  const place = page.getByRole('group', { name: '在哪台电脑的哪个目录' });
  const picker = page.getByRole('dialog', { name: '在哪台电脑的哪个目录' });

  test('目录按上一级归在一起，私有目录不列；能搜；选了就关，也能选回不放项目', async () => {
    const { conversations } = await showChat(draftWith());
    await expect.element(place.getByTitle('电脑')).toHaveTextContent('本机');
    await expect.element(place.getByTitle('目录')).toHaveTextContent('不放项目');
    await place.getByTitle('目录').click();
    await expect.element(picker.getByText('~/code')).toBeVisible();
    await expect.element(picker.getByText('chat-1')).not.toBeInTheDocument();
    await picker.getByRole('textbox', { name: '搜目录' }).fill('bet');
    await expect.element(picker.getByText('alpha')).not.toBeInTheDocument();
    await picker.getByRole('menuitemradio', { name: 'beta' }).click();
    await expect.element(picker).not.toBeInTheDocument();
    expect(conversations.drafts.at(-1)).toEqual({ workspaceId: WORKSPACES[1]?.id });
    await expect.element(input()).toHaveFocus();
    await expect.element(page.getByText('~/code/beta')).toBeVisible();
    await place.getByTitle('目录').click();
    await picker.getByRole('menuitemradio', { name: '不放项目' }).click();
    expect(conversations.drafts.at(-1)).toEqual({ workspaceId: null });
  });

  test('个人收藏里没有主目录（Mac 访达侧栏可以不勾它）：目录照样写成 ~/…（需求 0137）', async () => {
    await showChat(draftWith(), { favorites: [] });
    await place.getByTitle('目录').click();
    await expect.element(picker.getByText('~/code')).toBeVisible();
  });

  test('「从本机选别的目录…」没成：输入框上方写原因', async () => {
    await showChat(draftWith(), { pickedPath: '/data/gone' });
    await place.getByTitle('目录').click();
    await picker.getByRole('button', { name: '从本机选别的目录…' }).click();
    await expect
      .element(page.getByRole('alert').getByText('没有这个目录：/data/gone'))
      .toBeVisible();
  });
});

function longTalk(): Conversation {
  return liveWith(
    Array.from({ length: MANY_TURNS }, (_, index) =>
      index % 2 === 0 ? userItem(index + 1) : replyItem(index + 1),
    ),
  );
}

describe('时间线', () => {
  test('一轮里连续的工具调用合成一行，点开看每一步；每轮底下「拷贝」把回复写进剪贴板，旁边是工作了多久', async () => {
    const { clipboard } = await showChat(
      liveWith([userItem(1), toolItem(2, 'read'), toolItem(3, 'shell'), replyItem(4, '改好了')]),
    );
    const group = page.getByRole('button', { name: /读了 1 个文件 · 跑了 1 条命令/u });
    await expect.element(group).toBeVisible();
    await expect.element(page.getByText('tool.read')).not.toBeInTheDocument();
    await group.click();
    await expect.element(page.getByText('tool.read')).toBeVisible();
    await expect.element(page.getByText('工作了 3 秒')).toBeVisible();
    await page.getByRole('button', { name: '拷贝' }).click();
    await expect.poll(() => clipboard.writes).toEqual(['改好了']);
  });

  test('同一个文件改两次：工具那一行写「编辑了 2 次」，「改了几个文件」只留给回合末尾的改动卡（需求 0137）', async () => {
    await showChat(
      liveWith([userItem(1), toolItem(2, 'edit'), toolItem(3, 'edit'), replyItem(4, '改好了')]),
    );
    await expect.element(page.getByRole('button', { name: /^编辑了 2 次/u })).toBeVisible();
    await expect.element(page.getByText(/改了 1 个文件/u)).toBeVisible();
  });

  test('滚到顶自动往上翻；不在底部时「回到最新」，点了回到底部', async () => {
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
  });

  test('在跑：底下写此刻在做什么、能停；露出最近几步', async () => {
    const items = [userItem(1), toolItem(2, 'read'), toolItem(3, 'shell', 'running')];
    const { agents } = await showChat(liveWith(items, { agent: agentOf({ status: 'running' }) }));
    await expect.element(page.getByText('在跑命令')).toBeVisible();
    await expect.element(page.getByText('tool.shell')).toBeVisible();
    await page.getByRole('button', { name: /停止.*Esc/u }).click();
    expect(agents.calls.map((call) => call.method)).toContain('cancel');
  });

  test('右边的细滚动条：拖滑块内容跟着滚；放得下时没有', async () => {
    const { container } = await showChat(longTalk());
    const timeline = page.getByTestId('chat-timeline').element();
    const thumbOf = () => container.querySelector('[class*=track] i');
    await expect.poll(() => distanceToBottom(timeline)).toBeLessThanOrEqual(1);
    const thumb = thumbOf();
    const box = thumb?.getBoundingClientRect() ?? new DOMRect();
    const before = timeline.scrollTop;
    const pointer = (type: string, clientY: number) =>
      thumb?.dispatchEvent(
        new PointerEvent(type, { bubbles: true, pointerId: 1, clientX: box.x + 1, clientY }),
      );
    // 合成的指针没有真的按下，浏览器不让捕获它
    const capture = vi.spyOn(Element.prototype, 'setPointerCapture').mockReturnValue();
    onTestFinished(() => capture.mockRestore());
    act(() => void pointer('pointerdown', box.y + 10));
    act(() => void pointer('pointermove', box.y - 90));
    act(() => void pointer('pointerup', box.y - 90));
    expect(timeline.scrollTop).toBeLessThan(before - 100);
  });

  test('长对话左边一列小横条：停一下出那句话，点了跳过去', async () => {
    await showChat(longTalk(), { width: ROOMY_CARD });
    const outline = page.getByRole('navigation', { name: '你说过的话' });
    const entry = outline.getByRole('button', { name: /^第 3 句/u });
    await expect.element(entry).toBeVisible();
    await userEvent.hover(entry);
    await expect.element(outline.getByText('问题 5')).toBeVisible();
    await entry.click();
    await expect.element(entry).toHaveAttribute('aria-current', 'true');
    await userEvent.unhover(entry);
    const timeline = page.getByTestId('chat-timeline');
    const top = timeline.element().getBoundingClientRect().top;
    await expect
      .poll(() => timeline.getByText('问题 5').element().getBoundingClientRect().top - top)
      .toBeLessThan(60);
  });

  test('卡窄时小横条贴着左边缘缩成细条、不挡正文；停上去、键盘走进来就展开，离开收回；点了跳过去鼠标挪开也收回（需求 0138）', async () => {
    // 过渡关掉：展开晚 120 毫秒，开着的话「点了跳过去、挪开收回」那步可能在展开之前就量完了，查不出一直展开的毛病
    const noTransitions = document.createElement('style');
    noTransitions.textContent = '*, *::before, *::after { transition: none !important; }';
    document.head.append(noTransitions);
    onTestFinished(() => noTransitions.remove());
    await showChat(longTalk());
    const outline = page.getByRole('navigation', { name: '你说过的话' });
    const entry = outline.getByRole('button', { name: /^第 3 句/u });
    await expect.element(entry).toBeVisible();
    const timeline = page.getByTestId('chat-timeline').element();
    const textLeft =
      timeline.getBoundingClientRect().left +
      Number.parseFloat(getComputedStyle(timeline).paddingLeft);
    const barWidth = () => entry.element().querySelector('i')?.getBoundingClientRect().width ?? 0;
    expect(outline.element().getBoundingClientRect().right).toBeLessThanOrEqual(textLeft);
    await expect.poll(barWidth).toBeLessThan(THIN_BAR_PX);
    await userEvent.hover(entry);
    await expect.element(outline.getByText('问题 5')).toBeVisible();
    await expect.poll(barWidth).toBeGreaterThan(THIN_BAR_PX);
    await userEvent.unhover(entry);
    await expect.poll(barWidth).toBeLessThan(THIN_BAR_PX);
    // 键盘从输入框往回走一格就进到大纲（停在最新处，没有「回到最新」）：展开；走出去收回
    await userEvent.click(input());
    await userEvent.tab({ shift: true });
    await expect.poll(() => outline.element().contains(document.activeElement)).toBe(true);
    await expect.poll(barWidth).toBeGreaterThan(THIN_BAR_PX);
    await userEvent.tab();
    await expect.poll(barWidth).toBeLessThan(THIN_BAR_PX);
    // 鼠标点一句跳过去：焦点留在那条上，鼠标挪开照样收回
    await entry.click();
    await userEvent.unhover(entry);
    await expect.element(entry).toHaveFocus();
    await expect.poll(barWidth).toBeLessThan(THIN_BAR_PX);
  });

  test('打开长对话停在最新；往上翻着时发了一条，回到最新', async () => {
    const tall = Array.from({ length: 30 }, () => '一行').join('\n\n');
    const items = Array.from({ length: 24 }, (_, index) =>
      index % 2 === 0 ? userItem(index + 1) : replyItem(index + 1, tall),
    );
    const talk = liveWith(items);
    const { conversations } = await showChat(talk);
    const timeline = page.getByTestId('chat-timeline').element();
    await expect.poll(() => distanceToBottom(timeline)).toBeLessThanOrEqual(1);
    await expect.element(page.getByRole('button', { name: '回到最新' })).not.toBeInTheDocument();
    timeline.scrollTop -= 600;
    await expect.element(page.getByRole('button', { name: '回到最新' })).toBeVisible();
    const sent = localItem('再问一句');
    act(() => conversations.push({ window: { ...talk.window, items: [...items, sent] } }));
    await expect.poll(() => distanceToBottom(timeline)).toBeLessThanOrEqual(1);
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
  test('请求停在输入框上方，末尾写「等你在下面处理…」，下面那行写按什么键；点了交给后台', async () => {
    const agent = agentOf({ status: 'running', pendingPermissions: [REQUEST] });
    const { agents } = await showChat(liveWith([userItem(1)], { agent }));
    const dock = page.getByTestId('chat-dock');
    await expect.element(page.getByText('等你在下面处理…')).toBeVisible();
    await expect.element(page.getByText('↩ 同意 · Esc 拒绝 · 打字发出 = 拒绝并说明')).toBeVisible();
    await dock.getByRole('button', { name: ALLOW }).click();
    await expect
      .poll(() => agents.calls.filter((call) => call.method === 'respond'))
      .toHaveLength(1);
  });
});

function respondCalls(agents: Awaited<ReturnType<typeof showChat>>['agents']) {
  return agents.calls.filter((call) => call.method === 'respond');
}

describe('请求接键', () => {
  test('输入框空着按 ↩ 就是点主按钮；刚出来的一小会儿不接', async () => {
    // 时钟由用例拨：真实时间里机器一忙，按键会晚到，落在保护时间外面
    const clock = vi.spyOn(performance, 'now').mockReturnValue(ARRIVED_AT);
    onTestFinished(() => clock.mockRestore());
    const agent = agentOf({ status: 'running', pendingPermissions: [REQUEST] });
    const { agents } = await showChat(liveWith([userItem(1)], { agent }));
    await userEvent.click(input());
    clock.mockReturnValue(ARRIVED_AT + REQUEST_GUARD_MS - 1);
    await userEvent.keyboard('{Enter}');
    expect(respondCalls(agents)).toEqual([]);

    clock.mockReturnValue(ARRIVED_AT + REQUEST_GUARD_MS);
    await userEvent.keyboard('{Enter}');
    await expect.poll(() => respondCalls(agents).length).toBe(1);
    expect(respondCalls(agents)[0]).toMatchObject({
      input: { requestId: REQUEST.id, response: { behavior: 'allow' } },
    });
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

  test('输入框空着按 ↑ 翻出上一条自己发的；高级配置先占位，键盘走不到', async () => {
    await showChat(
      liveWith([userItem(1, '第一句'), replyItem(2), userItem(3, '第二句'), replyItem(4)]),
    );
    await userEvent.click(input());
    await userEvent.keyboard('{ArrowUp}');
    await expect.element(input()).toHaveValue('第二句');
    await expect.element(page.getByText('高级配置')).toBeInTheDocument();
    await expect.element(page.getByRole('button', { name: '高级配置' })).not.toBeInTheDocument();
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

  test('打开时对话就不在了：不摆空对话的标题和输入区，正中写为什么、怎么办（需求 0136）', async () => {
    await showChat(conversationOf({ phase: 'missing', agent: null }));
    await expect.element(page.getByText('这个对话不在了')).toBeVisible();
    await expect
      .element(page.getByText('可能在别处删掉了。关掉这个页签，或者从 agent对话树开一个新对话。'))
      .toBeVisible();
    await expect
      .element(page.getByRole('heading', { name: '要做点什么？' }))
      .not.toBeInTheDocument();
    await expect.element(input()).not.toBeInTheDocument();
    await expect.element(page.getByText('没有能用的 CLI')).not.toBeInTheDocument();
  });

  test('看着的对话被删掉：时间线留着、看得清最后的样子，没有输入区，也不写那句说明（需求 0136）', async () => {
    const { conversations } = await showChat(liveWith([userItem(1), replyItem(2)]));
    await expect.element(input()).toBeVisible();
    act(() => conversations.push({ phase: 'missing', agent: null }));
    await expect.element(page.getByText('这个对话不在了')).toBeVisible();
    await expect.element(page.getByText('问题 1')).toBeVisible();
    await expect.element(input()).not.toBeInTheDocument();
    await expect.element(page.getByText(/可能在别处删掉了/u)).not.toBeInTheDocument();
  });

  test('归档的对话：输入框的位置写「已归档，只能看」；点右边的「恢复」调后台', async () => {
    const archived = liveWith([userItem(1), replyItem(2)], {
      agent: agentOf({ archivedAt: '2026-12-05T13:00:00Z' }),
    });
    const { agents } = await showChat(archived);
    await expect.element(page.getByText('已归档，只能看')).toBeVisible();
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
    await segment('模型').click();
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
      // 打开对话时自己取的两样只读的（CLI 列表、需求 0137 起先取的命令表）不算，别的请求都要对上：「取消」只撤回
      .poll(() => agents.calls.filter((call) => !OPENING_READS.includes(call.method)))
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

const REWIND_ALL = { conversation: true, files: true, both: true };

function rewindButtons() {
  return page.getByRole('button', { name: '撤回' });
}

describe('撤回', () => {
  test('选了撤什么就撤；撤了对话、输入框空着，原来的字放回去', async () => {
    const agent = agentOf({ rewind: REWIND_ALL });
    const items = [userItem(1), replyItem(2), userItem(3, '换个说法'), replyItem(4)];
    const { conversations } = await showChat(liveWith(items, { agent }));
    expect(rewindButtons().elements()).toHaveLength(2);
    await rewindButtons().last().click();
    await expect.element(page.getByText('撤了就找不回来了')).toBeVisible();
    await page.getByRole('button', { name: '对话和文件都撤' }).click();
    await expect
      .poll(() => conversations.turnTools.rewinds)
      .toEqual([{ messageId: 'm-3', mode: 'both' }]);
    await expect.element(input()).toHaveValue('换个说法');
    await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
  });

  test('只撤文件的不动输入框；没撤成写原因', async () => {
    const agent = agentOf({ rewind: REWIND_ALL });
    const { conversations } = await showChat(liveWith([userItem(1), replyItem(2)], { agent }));
    conversations.turnTools.failRewindWith(new Error('没撤成'));
    await rewindButtons().click();
    await page.getByRole('button', { name: '只把文件改回去' }).click();
    await expect.element(page.getByRole('alert')).toHaveTextContent('没撤成');
    await expect.element(input()).toHaveValue('');
  });

  test('只给这个 CLI 支持的；一种都不支持就没有', async () => {
    const agent = agentOf({ rewind: { ...REWIND_ALL, files: false, both: false } });
    const { conversations } = await showChat(liveWith([userItem(1), replyItem(2)], { agent }));
    await rewindButtons().click();
    expect(page.getByRole('button', { name: '只撤对话' }).elements()).toHaveLength(1);
    expect(page.getByRole('button', { name: '只把文件改回去' }).elements()).toHaveLength(0);
    act(() => conversations.push({ agent: agentOf() }));
    await expect.element(rewindButtons()).not.toBeInTheDocument();
  });
});

describe('统计、用量、后台任务', () => {
  const TURN_METRICS = [
    { label: 'Elapsed', value: '1m 05s' },
    { label: 'Cost', value: '$0.04' },
    { label: 'Vibes', value: '好' },
  ];

  test('一轮末尾的统计：认得的写中文，不认得的照原文；「工作了多久」用引擎量的，写成界面的说法', async () => {
    const reply = replyItem(2, '好了', TURN_METRICS);
    await showChat(liveWith([userItem(1), reply, userItem(3), replyItem(4)]));
    await expect.element(page.getByText('工作了 1 分 5 秒')).toBeVisible();
    await expect.element(page.getByText('工作了 1 秒')).toBeVisible();
    await page.getByRole('button', { name: '统计' }).click();
    const stats = page.getByRole('dialog', { name: '统计' });
    await expect.element(stats.getByText('花费')).toBeVisible();
    await expect.element(stats.getByText('$0.04')).toBeVisible();
    await expect.element(stats.getByText('Vibes')).toBeVisible();
  });

  test('上下文用量：读得出百分比，点开看数目和整个对话的累计；没报过的没有', async () => {
    const usage = { contextWindowUsedTokens: 150_000, contextWindowMaxTokens: 200_000 };
    const sessionMetrics = [{ label: 'Tokens', value: '1.2M / 30k' }];
    const { conversations } = await showChat(
      liveWith([userItem(1)], { agent: agentOf({ usage, sessionMetrics }) }),
    );
    const ring = page.getByRole('button', { name: '上下文用了 75%' });
    await ring.click();
    const panel = page.getByRole('dialog', { name: '上下文用了 75%' });
    await expect.element(panel.getByText('150k / 200k')).toBeVisible();
    await expect.element(panel.getByText('1.2M / 30k')).toBeVisible();
    act(() => conversations.push({ agent: agentOf() }));
    await expect.element(ring).not.toBeInTheDocument();
  });

  test('后台任务：点开看命令和跑了多久，能停的能停；都没了这一行也没了', async () => {
    const startedAt = new Date(Date.now() - 65_000).toISOString();
    const server = { id: 'w1', kind: 'shell', description: null, command: 'pnpm dev', startedAt };
    const watch = { id: 'w2', kind: 'x', description: '盯着日志', command: null, startedAt };
    const { conversations } = await showChat(
      liveWith([userItem(1)], {
        backgroundWork: [
          { ...server, canStop: true },
          { ...watch, canStop: false },
        ],
      }),
    );
    const head = page.getByRole('button', { name: '2 个后台任务在跑' });
    await head.click();
    await expect.element(page.getByText('pnpm dev')).toBeVisible();
    await expect.element(page.getByText('盯着日志')).toBeVisible();
    await expect.element(page.getByText(/^1 分 \d 秒$/u).first()).toBeVisible();
    await page.getByRole('button', { name: '停止' }).click();
    expect(conversations.turnTools.stoppedWork).toEqual(['w1']);
    act(() => conversations.push({ backgroundWork: [] }));
    await expect.element(page.getByText(/个后台任务在跑/u)).not.toBeInTheDocument();
  });

  test('按 ⌘/ 打开选模型的弹层，停在模型那一栏；Esc 关掉，焦点回到输入框', async () => {
    await showChat(liveWith([userItem(1), replyItem(2)]));
    await userEvent.click(input());
    await userEvent.keyboard('{Meta>}/{/Meta}');
    await expect.element(page.getByRole('dialog', { name: '模型和强度' })).toBeVisible();
    await expect.element(optionIn('模型', /Opus/u)).toBeChecked();
    await userEvent.keyboard('{Escape}');
    await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
    await expect.element(input()).toHaveFocus();
    await expect.element(input()).toHaveValue('');
  });
});

function suggestions() {
  return page.getByRole('option');
}

function inDirectory(): Conversation {
  return liveWith([userItem(1), replyItem(2)]);
}

/** 取命令表的那几次调用。 */
function commandCallsOf(agents: { readonly calls: readonly { readonly method: string }[] }) {
  return agents.calls
    .map((call) => call.method)
    .filter((method) => method === 'listCommands' || method === 'listDraftCommands');
}

describe('输入框里的 @ 和 /', () => {
  test('已有对话一打开就先取命令表，打 / 时直接出，不再取一次（需求 0137）', async () => {
    const { agents } = await showChat(inDirectory());
    await expect.poll(() => commandCallsOf(agents)).toEqual(['listCommands']);
    await userEvent.click(input());
    await userEvent.keyboard('/');
    await expect.element(suggestions().first()).toBeVisible();
    expect(commandCallsOf(agents)).toEqual(['listCommands']);
  });

  test('草稿打开时不先取命令表，打 / 才取（跟内部引擎的客户端一样）', async () => {
    const { agents } = await showChat(draftWith());
    await expect.element(input()).toBeVisible();
    expect(commandCallsOf(agents)).toEqual([]);
    await userEvent.click(input());
    await userEvent.keyboard('/');
    await expect.poll(() => commandCallsOf(agents)).toEqual(['listDraftCommands']);
  });

  test('不放项目的新对话打 @：菜单里说先选目录，点「选目录…」直接开选择器（需求 0137）', async () => {
    const { filePicker } = await showChat(draftWith());
    await userEvent.click(input());
    await userEvent.keyboard('看看 @app');
    await expect.element(page.getByText('先选一个目录，才能 @ 文件')).toBeVisible();
    await expect.element(suggestions().first()).not.toBeInTheDocument();
    await page.getByRole('button', { name: '选目录…' }).click();
    expect(filePicker.picks.at(-1)).toMatchObject({ mode: 'directory', lockHost: true });
  });

  test('打 @ 出目录里的文件，最匹配的在最下面、先选着；↩ 换成带引号的路径，不发送', async () => {
    const { conversations } = await showChat(inDirectory());
    await userEvent.click(input());
    await userEvent.keyboard('看看 @app');
    await expect.element(suggestions().last().getByText('src/app.ts')).toBeVisible();
    await expect.element(suggestions().last()).toHaveAttribute('aria-selected', 'true');
    // 打字停一下才查，机器忙时「app」的结果会晚到；等它到了（只剩两项）再按键
    await expect.poll(() => suggestions().elements()).toHaveLength(2);
    await userEvent.keyboard('{ArrowUp}');
    await expect.element(suggestions().first()).toHaveAttribute('aria-selected', 'true');
    await userEvent.keyboard('{ArrowDown}{Enter}');
    await expect.element(input()).toHaveValue('看看 "src/app.ts"');
    await userEvent.keyboard(' 好');
    await expect.element(input()).toHaveValue('看看 "src/app.ts" 好');
    expect(conversations.sends).toEqual([]);
    await expect.element(suggestions().first()).not.toBeInTheDocument();
  });

  test('开头打 / 出全部命令，Tab 补全并带空格；句子中间只有 skill', async () => {
    await showChat(inDirectory());
    await userEvent.click(input());
    await userEvent.keyboard('/');
    await expect.poll(() => suggestions().elements()).toHaveLength(3);
    await userEvent.keyboard('rev{Tab}');
    await expect.element(input()).toHaveValue('/review ');
    await userEvent.keyboard('再 /');
    await expect.poll(() => suggestions().elements()).toHaveLength(2);
    expect(page.getByText('/compact').elements()).toHaveLength(0);
  });

  test('点一项也行，焦点留在输入框；Esc 只关菜单，不停对话', async () => {
    const running = { agent: agentOf({ status: 'running' }) };
    const { agents } = await showChat(liveWith([userItem(1)], running));
    await userEvent.click(input());
    await userEvent.keyboard('/');
    await suggestions().getByText('/deploy').click();
    await expect.element(input()).toHaveValue('/deploy ');
    await expect.element(input()).toHaveFocus();
    await userEvent.clear(input());
    await userEvent.keyboard('/re');
    await expect.element(suggestions()).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await expect.element(suggestions()).not.toBeInTheDocument();
    await userEvent.keyboard('v');
    await expect.element(input()).toHaveValue('/rev');
    expect(page.getByRole('option').elements()).toHaveLength(0);
    expect(agents.calls.map((call) => call.method)).not.toContain('cancel');
  });

  test('没有对得上的写一句；没取成写原因、能重试；取到过的不再取', async () => {
    const failures = { listCommands: new Error('CLI 没起来') };
    const { agents } = await showChat(inDirectory(), { failures });
    await userEvent.click(input());
    await userEvent.keyboard('/');
    await expect.element(page.getByText('取命令没成：CLI 没起来')).toBeVisible();
    Reflect.deleteProperty(failures, 'listCommands');
    await page.getByRole('button', { name: '重试' }).click();
    await expect.poll(() => suggestions().elements()).toHaveLength(3);
    // 取成以后就记着：打开时先取的那次（需求 0137）、没取成的几次都不算，之后不再取
    const fetched = commandCallsOf(agents).length;
    await userEvent.keyboard('zzz');
    await expect.element(page.getByText('没有对得上的命令')).toBeVisible();
    await userEvent.clear(input());
    await userEvent.keyboard('/');
    await expect.poll(() => suggestions().elements()).toHaveLength(3);
    expect(commandCallsOf(agents)).toHaveLength(fetched);
  });

  test('草稿没选目录：打 @ 不列文件（只说先选目录）；打 / 按选择取命令', async () => {
    const { agents } = await showChat(draftWith());
    await userEvent.click(input());
    await userEvent.keyboard('@app');
    expect(suggestions().elements()).toHaveLength(0);
    await userEvent.clear(input());
    await userEvent.keyboard('/');
    await expect.poll(() => suggestions().elements()).toHaveLength(3);
    expect(agents.calls.at(-1)).toMatchObject({
      method: 'listDraftCommands',
      input: { provider: 'claude', model: 'opus' },
    });
  });
});

const SUBAGENT = {
  id: 's1',
  parentSubagentId: null,
  provider: 'claude',
  title: '查 FLIP 怎么做',
  description: null,
  subtitle: '读了 3 个网页',
  status: 'running' as const,
  createdAt: '2026-12-06T12:00:01Z',
  updatedAt: '2026-12-06T12:00:02Z',
  toolCallId: 'call-2',
};

function subagentCall(): ChatItem {
  return toolItem(2, 'subAgent');
}

function subagentLineIn(card: { readonly container: HTMLElement }): Element {
  const line = card.container.querySelector('[aria-expanded]');
  if (line === null) {
    throw new Error('这张卡上没有子 agent 那一行');
  }
  return line;
}

describe('子 agent', () => {
  test('起它的那条工具调用变成一张卡：这一批怎么样了、名字、补充说明', async () => {
    const items = [userItem(1), subagentCall(), replyItem(3)];
    await showChat(liveWith(items, { subagents: [SUBAGENT] }));
    await expect.element(page.getByText('派了 1 个子 agent，同时在干')).toBeVisible();
    await expect.element(page.getByText('查 FLIP 怎么做')).toBeVisible();
    await expect.element(page.getByText('读了 3 个网页')).toBeVisible();
  });

  test('同一批连着起的几个合成一张卡；有任务就拿任务当名字，CLI 还没给补充说明时灰字写类型', async () => {
    const items = [userItem(1), subagentCall(), toolItem(3, 'subAgent')];
    const glm = 'general-purpose · glm-5.4 · High · 8.7k tokens';
    const subagents = [
      { ...SUBAGENT, title: 'general-purpose', description: '总结 README.md', subtitle: glm },
      {
        ...SUBAGENT,
        id: 's2',
        title: 'general-purpose',
        description: '统计 notes.txt 行数',
        subtitle: null,
        toolCallId: 'call-3',
      },
    ];
    await showChat(liveWith(items, { subagents }));
    await expect.element(page.getByText('派了 2 个子 agent，同时在干')).toBeVisible();
    expect(page.getByText(/个子 agent，同时在干/u).elements()).toHaveLength(1);
    await expect.element(page.getByText('总结 README.md')).toBeVisible();
    await expect.element(page.getByText(glm)).toBeVisible();
    await expect.element(page.getByText('统计 notes.txt 行数')).toBeVisible();
    await expect.element(page.getByText('general-purpose', { exact: true })).toBeVisible();
  });

  test('点开看过程：主 agent 交给它的任务写在「任务」那一行，不画成自己说的话', async () => {
    const items = [userItem(1), subagentCall()];
    const { conversations } = await showChat(liveWith(items, { subagents: [SUBAGENT] }));
    await page.getByRole('button', { name: /查 FLIP 怎么做/u }).click();
    const steps = [userItem(9, '读几篇讲 FLIP 的文章'), replyItem(10, '查到了，用 FLIP')];
    act(() =>
      conversations.subagents.push('s1', { window: { ...conversationOf().window, items: steps } }),
    );
    await expect
      .element(page.getByRole('button', { name: /任务\s*读几篇讲 FLIP 的文章/u }))
      .toBeVisible();
    await expect.element(page.getByText('查到了，用 FLIP')).toBeVisible();
  });

  test('输入框上沿写着几个子 agent、几个在干；点开一个一行，收走干完的以后只剩在干的', async () => {
    const subagents = [
      SUBAGENT,
      { ...SUBAGENT, id: 's2', title: '看 Codex 怎么做', status: 'completed' as const },
    ];
    await showChat(liveWith([userItem(1), subagentCall()], { subagents }));
    const pill = page.getByRole('button', { name: /2 个子 agent\s*1 个在干/u });
    await pill.click();
    await page.getByRole('button', { name: '收走干完的' }).click();
    await expect
      .element(page.getByRole('button', { name: /1 个子 agent\s*1 个在干/u }))
      .toBeVisible();
    // 时间线里照旧两个都在
    await expect.element(page.getByText('还有 1 个子 agent 在干')).toBeVisible();
    await expect.element(page.getByText('看 Codex 怎么做')).toBeVisible();
  });

  test('点开才订它的过程，内容跟着长；收起就放手', async () => {
    const items = [userItem(1), subagentCall()];
    const { conversations } = await showChat(liveWith(items, { subagents: [SUBAGENT] }));
    const line = page.getByRole('button', { name: /查 FLIP 怎么做/u });
    expect(conversations.subagents.watched).toEqual([]);
    await line.click();
    expect(conversations.subagents.watched).toEqual(['s1']);
    await expect.element(page.getByText('正在取它做了什么…')).toBeVisible();

    const window = { ...conversationOf().window, items: [replyItem(9, '查到了，用 FLIP')] };
    act(() => conversations.subagents.push('s1', { window }));
    await expect.element(page.getByText('查到了，用 FLIP')).toBeVisible();

    await line.click();
    expect(conversations.subagents.released).toEqual(['s1']);
    await expect.element(page.getByText('查到了，用 FLIP')).not.toBeInTheDocument();
  });

  test('它自己起的缩进一层；跑完、失败各有记号', async () => {
    const child = { ...SUBAGENT, id: 's2', parentSubagentId: 's1', title: '看 Codex 怎么做' };
    const subagents = [
      { ...SUBAGENT, status: 'completed' as const },
      { ...child, status: 'failed' as const },
    ];
    const { container } = await showChat(liveWith([userItem(1), subagentCall()], { subagents }));
    await expect.element(page.getByLabelText('跑完了').first()).toBeVisible();
    await expect.element(page.getByLabelText('失败').first()).toBeVisible();
    await expect.element(page.getByText('1 个干完，1 个停下了')).toBeVisible();
    const lines = [...container.querySelectorAll('[aria-expanded]')].filter((each) =>
      each.textContent?.includes('怎么做'),
    );
    const indents = lines.map((line) =>
      line.parentElement instanceof HTMLElement ? line.parentElement.style.marginLeft : null,
    );
    expect(indents).toEqual(['0px', '18px']);
  });

  test('列表还没订到时，照旧按普通工具调用画', async () => {
    await showChat(liveWith([userItem(1), subagentCall()], { subagents: null }));
    await expect.element(page.getByText('tool.subAgent')).toBeVisible();
    expect(page.getByText('子 agent', { exact: true }).elements()).toHaveLength(0);
  });
  test('被取消的也有记号；过程取不到时写一句，不是空白', async () => {
    const canceled = { ...SUBAGENT, status: 'canceled' as const };
    const items = [userItem(1), subagentCall()];
    const { conversations } = await showChat(liveWith(items, { subagents: [canceled] }));
    await expect.element(page.getByLabelText('被取消')).toBeVisible();
    await page.getByRole('button', { name: /查 FLIP 怎么做/u }).click();
    act(() => conversations.subagents.push('s1', { sync: 'error' }));
    await expect.element(page.getByText('这个子 agent 不在了')).toBeVisible();
  });

  test('没给标题时拿工具调用上的说明当标题，补充说明不重复一遍', async () => {
    const nameless = { ...SUBAGENT, title: null, description: '去查 FLIP', subtitle: null };
    await showChat(liveWith([userItem(1), subagentCall()], { subagents: [nameless] }));
    await expect.element(page.getByRole('button', { name: /去查 FLIP/u })).toBeVisible();
    expect(page.getByText('去查 FLIP').elements()).toHaveLength(1);
  });

  test('同一个对话开在两处，各记各的展开', async () => {
    const live = liveWith([userItem(1), subagentCall()], { subagents: [SUBAGENT] });
    const here = await showChat(live);
    const there = await showChat(live);
    await userEvent.click(subagentLineIn(here));
    expect(subagentLineIn(here).getAttribute('aria-expanded')).toBe('true');
    expect(subagentLineIn(there).getAttribute('aria-expanded')).toBe('false');
  });
});

function forkButton() {
  return page.getByRole('button', { name: /分叉/u });
}

describe('分叉', () => {
  const EPOCH = 'epoch-1';
  const HISTORY = {
    kind: 'chatHistory',
    title: 'Chat history',
    text: '<chat-history-summary>…</chat-history-summary>',
    itemCount: 12,
    sourceAgentId: TEST_AGENT_ID,
  } as const;

  test('一轮说完，底下的「分叉」分到这一轮最后一条，新对话在新页签里打开', async () => {
    const items = [userItem(1), replyItem(2)];
    const { conversations, opened } = await showChat(liveWith(items));
    await forkButton().click();
    expect(conversations.forks.boundaries).toEqual([{ epoch: EPOCH, seq: 2 }]);
    expect(opened.requests).toEqual([
      {
        kind: AGENT_SCENE,
        target: { hostId: TEST_HOST, agentId: FORKED_AGENT_ID },
        placement: undefined,
      },
    ]);
    // 新卡接住草稿以后才放手
    expect(conversations.forks.releases()).toBe(1);
  });

  test('按住 ⌥ 点是在旁边新开一张卡', async () => {
    const { opened } = await showChat(liveWith([userItem(1), replyItem(2)]));
    await forkButton().click({ modifiers: ['Alt'] });
    expect(opened.requests.map((request) => request.placement)).toEqual(['new-card']);
  });

  test('还在跑的那一轮底下是「分叉到现在」，带的是到此刻为止', async () => {
    const agent = agentOf({ status: 'running' });
    const { conversations } = await showChat(liveWith([userItem(1)], { agent }));
    await page.getByRole('button', { name: '分叉到现在' }).click();
    expect(conversations.forks.boundaries).toEqual([null]);
  });

  test('分叉没成时卡上说一句，不留下什么', async () => {
    const { conversations, opened } = await showChat(liveWith([userItem(1), replyItem(2)]));
    conversations.forks.failWith(new Error('取不到这段历史'));
    await forkButton().click();
    await expect.element(page.getByText('取不到这段历史')).toBeVisible();
    expect(opened.requests).toEqual([]);
  });

  test('分叉进行中那个按钮灰着、图标转着，别的分叉照样能点；分完了恢复（需求 0124）', async () => {
    const items = [userItem(1), replyItem(2), userItem(3), replyItem(4)];
    const { conversations, opened } = await showChat(liveWith(items));
    const release = conversations.forks.hold();
    const forks = page.getByRole('button', { name: '分叉', exact: true });
    const spinning = (index: number) =>
      forks.nth(index).element().querySelector(`.${turnStyles.forking}`) !== null;
    await forks.nth(0).click();
    await expect.element(forks.nth(0)).toBeDisabled();
    expect(spinning(0)).toBe(true);
    await expect.element(forks.nth(1)).toBeEnabled();
    expect(spinning(1)).toBe(false);
    release();
    await expect.poll(() => opened.requests).toHaveLength(1);
    await expect.element(forks.nth(0)).toBeEnabled();
    expect(spinning(0)).toBe(false);
  });

  test('第一处还在分叉时把第二处点两下：第二处点下就灰，只分叉一次（需求 0124）', async () => {
    const items = [userItem(1), replyItem(2), userItem(3), replyItem(4)];
    const { conversations, opened } = await showChat(liveWith(items));
    const release = conversations.forks.hold();
    const forks = page.getByRole('button', { name: '分叉', exact: true });
    await forks.nth(0).click();
    await expect.element(forks.nth(0)).toBeDisabled();
    await forks.nth(1).click();
    await expect.element(forks.nth(1)).toBeDisabled();
    await userEvent.click(forks.nth(1), { force: true });
    release();
    await expect.poll(() => opened.requests).toHaveLength(2);
    expect(conversations.forks.boundaries).toHaveLength(2);
  });

  test('还在跑的那一轮：「分叉到现在」分着时灰着、图标转着，分完了恢复（需求 0124）', async () => {
    const agent = agentOf({ status: 'running' });
    const { conversations, opened } = await showChat(liveWith([userItem(1)], { agent }));
    const release = conversations.forks.hold();
    const fork = page.getByRole('button', { name: '分叉到现在' });
    await fork.click();
    await expect.element(fork).toBeDisabled();
    expect(fork.element().querySelector(`.${turnStyles.forking}`)).not.toBeNull();
    release();
    await expect.poll(() => opened.requests).toHaveLength(1);
    await expect.element(fork).toBeEnabled();
    expect(fork.element().querySelector(`.${turnStyles.forking}`)).toBeNull();
  });

  test('分叉没成的那句话，下一次操作时清掉（需求 0124）', async () => {
    const { conversations } = await showChat(liveWith([userItem(1), replyItem(2)]));
    conversations.forks.failWith(new Error('取不到这段历史'));
    await forkButton().click();
    await expect.element(page.getByText('取不到这段历史')).toBeVisible();
    await userEvent.type(input(), '接着');
    await expect.element(page.getByText('取不到这段历史')).not.toBeInTheDocument();
  });

  test('前面的命令还没跑完时点分叉：点下就灰、图标转着，放行后只分一次（需求 0124）', async () => {
    const agent = agentOf({ status: 'running' });
    const items = [userItem(1), replyItem(2), userItem(3)];
    const { agents, conversations, opened } = await showChat(liveWith(items, { agent }));
    const release = agents.hold('cancel');
    await page.getByRole('button', { name: '停止' }).first().click();
    const fork = page.getByRole('button', { name: '分叉', exact: true });
    await fork.click();
    await expect.element(fork).toBeDisabled();
    expect(fork.element().querySelector(`.${turnStyles.forking}`)).not.toBeNull();
    await userEvent.click(fork, { force: true });
    release();
    await expect.poll(() => opened.requests).toHaveLength(1);
    expect(conversations.forks.boundaries).toHaveLength(1);
    await expect.element(fork).toBeEnabled();
  });

  test('同样的原因再没成一次，那句话照样再说一遍（需求 0124）', async () => {
    const { conversations } = await showChat(liveWith([userItem(1), replyItem(2)]));
    conversations.forks.failWith(new Error('取不到这段历史'));
    await forkButton().click();
    await expect.element(page.getByText('取不到这段历史')).toBeVisible();
    await userEvent.type(input(), '接着');
    await expect.element(page.getByText('取不到这段历史')).not.toBeInTheDocument();
    await forkButton().click();
    await expect.element(page.getByText('取不到这段历史')).toBeVisible();
  });

  test('卡重新画出来时，不把上一次分叉没成的那句话翻出来（需求 0124）', async () => {
    const { conversations, remount } = await showChat(liveWith([userItem(1), replyItem(2)]));
    conversations.forks.failWith(new Error('取不到这段历史'));
    await forkButton().click();
    await expect.element(page.getByText('取不到这段历史')).toBeVisible();
    remount();
    await expect.element(forkButton()).toBeEnabled();
    expect(page.getByText('取不到这段历史').elements()).toHaveLength(0);
  });

  test('点分叉时先清掉上一次的提示（需求 0124）', async () => {
    const { conversations, clipboard } = await showChat(liveWith([userItem(1), replyItem(2)]));
    clipboard.failNext('INTERNAL');
    await page.getByRole('button', { name: '拷贝', exact: true }).click();
    const said = page.getByText('没能拷贝：写剪贴板出错了，再拷贝一次试试');
    await expect.element(said).toBeVisible();
    conversations.forks.hold();
    await forkButton().click();
    await expect.element(said).not.toBeInTheDocument();
  });

  test('已归档的对话上不出分叉', async () => {
    const agent = agentOf({ archivedAt: '2026-12-06T12:00:00Z' });
    await showChat(liveWith([userItem(1), replyItem(2)], { agent }));
    expect(forkButton().elements()).toHaveLength(0);
  });

  test('分叉来的草稿：输入框上方写带了几条，✕ 去掉', async () => {
    const draft = { ...conversationOf().draft, attachments: [HISTORY] };
    const source = agentOf({ title: '给输入框加 @' });
    const { conversations } = await showChat(
      conversationOf({ agent: null, phase: 'draft', draft }),
    );
    await expect.element(page.getByText('带了原对话的 12 条记录')).toBeVisible();

    // 原对话查到了标题就写上
    act(() => conversations.push({ agent: source }));
    await expect.element(page.getByText('带了「给输入框加 @」的 12 条记录')).toBeVisible();

    await page.getByRole('button', { name: '不带这段记录' }).click();
    expect(conversations.drafts.at(-1)).toEqual({ attachments: [] });
  });
});

const SENT_IMAGE = {
  id: 'img-1',
  name: '截图.png',
  mimeType: 'image/png',
  size: 2048,
  path: `${TEST_HOME}/uploads/截图.png`,
};

function attachMenu() {
  return page.getByRole('button', { name: '附件' });
}

/** 自己发过的、带着一张图的那条消息。 */
function sentWithImage(): ChatItem {
  const item = userItem(1, '看看这个');
  return item.kind === 'message.user'
    ? { ...item, data: { ...item.data, images: [SENT_IMAGE] } }
    : item;
}

const PNG_FILE = new File([new Uint8Array([1, 2, 3])], '截图.png', { type: 'image/png' });

function filesTransfer(files: readonly File[]): DataTransfer {
  const transfer = new DataTransfer();
  files.forEach((file) => transfer.items.add(file));
  return transfer;
}

/** 在卡里某处发一个拖放事件，回它有没有被拦下。 */
function dragOn(target: Element, type: string, transfer: DataTransfer): boolean {
  const event = new DragEvent(type, { dataTransfer: transfer, bubbles: true, cancelable: true });
  return !target.dispatchEvent(event);
}

function dropHint() {
  return page.getByText('松开就加进来');
}

describe('附件', () => {
  test('＋ 挑图片：锁在这台电脑上只让选图片，挑完加进草稿、输入框里出一张缩略图', async () => {
    const { conversations, filePicker } = await showChat(liveWith([userItem(1)]), {
      pickedPath: `${TEST_HOME}/截图.png`,
    });
    await attachMenu().click();
    await page.getByRole('button', { name: '从电脑选图片…' }).click();
    const asked = filePicker.picks.at(-1);
    expect(asked).toMatchObject({ hostId: TEST_HOST, lockHost: true, mode: 'files' });
    expect(conversations.uploads.sources).toEqual([
      [{ kind: 'path', path: `${TEST_HOME}/截图.png` }],
    ]);
    await expect.element(page.getByAltText('截图.png')).toBeVisible();
  });

  test('＋ 挑文件：小块上是名字和大小，✕ 只去掉这一个', async () => {
    const { conversations } = await showChat(liveWith([userItem(1)]), {
      pickedPath: `${TEST_HOME}/跑崩了.log`,
    });
    await attachMenu().click();
    await page.getByRole('button', { name: '从电脑选文件…' }).click();
    await expect.element(page.getByText('跑崩了.log')).toBeVisible();
    await expect.element(page.getByText('2 KB')).toBeVisible();
    await page.getByRole('button', { name: '去掉这个附件' }).click();
    expect(conversations.drafts.at(-1)).toEqual({ attachments: [] });
  });

  test('在输入框里粘贴图片：读成内容交上去，粘文字照旧', async () => {
    const { conversations } = await showChat(liveWith([userItem(1)]));
    const box = input().element();
    const clipboard = new DataTransfer();
    clipboard.items.add(new File([new Uint8Array([1, 2, 3])], '截图.png', { type: 'image/png' }));
    box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: clipboard, bubbles: true }));
    await expect.poll(() => conversations.uploads.sources.length).toBe(1);
    expect(conversations.uploads.sources[0]?.[0]).toMatchObject({
      kind: 'data',
      name: '截图.png',
      mimeType: 'image/png',
    });

    // 粘的是文字：不拦，也不往上交
    box.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: new DataTransfer(), bubbles: true }),
    );
    expect(conversations.uploads.sources).toHaveLength(1);
  });

  test('把文件拖进 agent对话框：盖一层「松开就加进来」，松开后按顺序一次交上去', async () => {
    const { conversations } = await showChat(liveWith([userItem(1)]));
    const target = page.getByText('问题 1').element();
    const transfer = filesTransfer([PNG_FILE, new File(['崩了'], '跑崩了.log', { type: '' })]);
    expect(dragOn(target, 'dragenter', transfer)).toBe(true);
    // 拦下 dragover 才放得下；不拦的话浏览器会去打开这个文件
    expect(dragOn(target, 'dragover', transfer)).toBe(true);
    await expect.element(dropHint()).toBeVisible();
    expect(dragOn(target, 'drop', transfer)).toBe(true);
    await expect.poll(() => conversations.uploads.sources.length).toBe(1);
    // 系统没给类型的当二进制交
    expect(conversations.uploads.sources[0]).toMatchObject([
      { kind: 'data', name: '截图.png', mimeType: 'image/png' },
      { kind: 'data', name: '跑崩了.log', mimeType: 'application/octet-stream' },
    ]);
    await expect.element(dropHint()).not.toBeVisible();
    await expect.element(page.getByAltText('截图.png')).toBeVisible();
  });

  test('拖进来又拖出去：经过卡里的几层时那一层一直在，真拖出去才退掉，什么都不加', async () => {
    const { conversations } = await showChat(liveWith([userItem(1)]));
    const message = page.getByText('问题 1').element();
    const box = input().element();
    const transfer = filesTransfer([PNG_FILE]);
    dragOn(message, 'dragenter', transfer);
    // 从消息挪到输入框：先进输入框、再离开消息
    dragOn(box, 'dragenter', transfer);
    dragOn(message, 'dragleave', transfer);
    await expect.element(dropHint()).toBeVisible();
    dragOn(box, 'dragleave', transfer);
    await expect.element(dropHint()).not.toBeVisible();
    expect(conversations.uploads.sources).toEqual([]);
  });

  test('拖的是一段文字：不盖、不拦，照浏览器原来的样子', async () => {
    const { conversations } = await showChat(liveWith([userItem(1)]));
    const box = input().element();
    const transfer = new DataTransfer();
    transfer.setData('text/plain', '一段字');
    expect(dragOn(box, 'dragenter', transfer)).toBe(false);
    expect(dragOn(box, 'dragover', transfer)).toBe(false);
    expect(dragOn(box, 'drop', transfer)).toBe(false);
    await expect.element(dropHint()).not.toBeVisible();
    expect(conversations.uploads.sources).toEqual([]);
  });

  test('只拖了空文件：拦下来，但什么都不交', async () => {
    const { conversations } = await showChat(liveWith([userItem(1)]));
    const target = page.getByText('问题 1').element();
    const transfer = filesTransfer([new File([], '空的.txt', { type: 'text/plain' })]);
    dragOn(target, 'dragenter', transfer);
    expect(dragOn(target, 'drop', transfer)).toBe(true);
    await expect.element(dropHint()).not.toBeVisible();
    expect(conversations.uploads.sources).toEqual([]);
  });

  test('已归档的对话：拖上来显示不能放，松开也不收', async () => {
    const agent = agentOf({ archivedAt: '2026-12-06T12:00:00Z' });
    const { conversations } = await showChat(liveWith([userItem(1)], { agent }));
    const target = page.getByText('问题 1').element();
    const transfer = filesTransfer([PNG_FILE]);
    dragOn(target, 'dragenter', transfer);
    dragOn(target, 'dragover', transfer);
    expect(transfer.dropEffect).toBe('none');
    await expect.element(dropHint()).not.toBeVisible();
    dragOn(target, 'drop', transfer);
    expect(conversations.uploads.sources).toEqual([]);
  });

  test('拖进来的超过 32MB：读之前就挡住，写明哪个太大，整批都不交', async () => {
    const { conversations } = await showChat(liveWith([userItem(1)]));
    const target = page.getByText('问题 1').element();
    const huge = new File([new Uint8Array(MAX_INLINE_ATTACHMENT_BYTES + 1)], '录屏.mov', {
      type: 'video/quicktime',
    });
    const transfer = filesTransfer([PNG_FILE, huge]);
    dragOn(target, 'dragenter', transfer);
    dragOn(target, 'drop', transfer);
    await expect.element(page.getByText('加附件没成：「录屏.mov」超过 32MB')).toBeVisible();
    expect(conversations.uploads.sources).toEqual([]);
  });

  test('拖进来的传不上去：输入框上方写「加附件没成」和原因，草稿不变', async () => {
    const { conversations } = await showChat(liveWith([userItem(1)]));
    conversations.uploads.failWith(new Error('「录屏.mov」超过 32MB'));
    const target = page.getByText('问题 1').element();
    const transfer = filesTransfer([new File(['x'], '录屏.mov', { type: 'video/quicktime' })]);
    dragOn(target, 'dragenter', transfer);
    dragOn(target, 'drop', transfer);
    await expect.element(page.getByText('加附件没成：「录屏.mov」超过 32MB')).toBeVisible();
    expect(conversations.drafts).toEqual([]);
  });

  test('只挑了附件、一个字没写也能发', async () => {
    const { conversations } = await showChat(liveWith([userItem(1)]), {
      pickedPath: `${TEST_HOME}/截图.png`,
    });
    const send = page.getByRole('button', { name: '发送' });
    await expect.element(send).toBeDisabled();
    await attachMenu().click();
    await page.getByRole('button', { name: '从电脑选图片…' }).click();
    await expect.element(send).not.toBeDisabled();
    await send.click();
    expect(conversations.sends).toEqual(['steer']);
  });

  test('分叉来的草稿去掉那段记录时，挑好的附件还在', async () => {
    const history = {
      kind: 'chatHistory',
      title: 'Chat history',
      text: '…',
      itemCount: 4,
      sourceAgentId: TEST_AGENT_ID,
    } as const;
    const draft = { ...conversationOf().draft, attachments: [history] };
    const { conversations } = await showChat(
      conversationOf({ agent: null, phase: 'draft', draft, sync: 'live' }),
      { pickedPath: `${TEST_HOME}/跑崩了.log` },
    );
    await attachMenu().click();
    await page.getByRole('button', { name: '从电脑选文件…' }).click();
    await page.getByRole('button', { name: '不带这段记录' }).click();
    const left = conversations.drafts.at(-1)?.attachments ?? [];
    expect(left.map((each) => each.kind)).toEqual(['uploadedFile']);
  });

  test('自己发过的图在那条消息上面，点开看大图', async () => {
    await showChat(liveWith([sentWithImage(), replyItem(2)]));
    await expect.element(page.getByAltText('截图.png').first()).toBeVisible();
    await page.getByRole('button', { name: '看大图' }).click();
    await expect.element(page.getByRole('dialog', { name: '看大图' })).toBeVisible();
  });

  test('排队的消息带着附件：写明带了几个，撤回来时附件也回到草稿', async () => {
    const queued = {
      id: 'q1',
      enqueuedAt: '2026-12-06T12:00:00Z',
      text: '排着的那条',
      held: false,
      state: 'queued' as const,
      attachments: [{ ...SENT_IMAGE, kind: 'uploadedFile' as const, role: 'image' as const }],
    };
    const queue = { items: [queued], held: false };
    const { conversations } = await showChat(liveWith([userItem(1)], { queue }), {
      withdrawQueued: { item: queued },
    });
    await expect.element(page.getByText('带了 1 个附件')).toBeVisible();
    await page.getByRole('button', { name: '编辑' }).click();
    const restored = conversations.drafts.at(-1)?.attachments ?? [];
    expect(restored.map((each) => each.kind)).toEqual(['uploadedFile']);
  });
});

const COPY_ITEM = '拷贝这一条';

// 渲染器经 actions.copy 交来的拷贝（自己的消息、错误卡、文件标签都是这样）
function CopyableItem(props: ChatItemViewProps): ReactNode {
  const { item, actions } = props;
  const text = 'text' in item.data ? item.data.text : item.kind;
  return (
    <button onClick={() => actions.copy(text)} aria-label={COPY_ITEM}>
      {text}
    </button>
  );
}

describe('拷贝（需求 0124）', () => {
  test('写剪贴板是拷贝命令里第一个 await：派发以后、下一个宏任务之前就写了，点击带来的激活还在', async () => {
    const { model, clipboard } = await showChat(liveWith([userItem(1), replyItem(2)]));
    // 先等前面排着的命令跑完，拷贝在空着的队列上派发
    await model.dispatch('setExpanded', { key: 'seq:1', isExpanded: false });
    const writesAtNextTask = new Promise<number>((resolve) => {
      setTimeout(() => resolve(clipboard.writes.length), 0);
    });
    const copying = model.dispatch('copyText', { text: '回复' });
    expect(await writesAtNextTask).toBe(1);
    await copying;
  });

  test('拷贝成了不碰别的命令的报错：排在它前面、后来没成的命令的原因留着（需求 0124）', async () => {
    const agent = agentOf({ status: 'running' });
    const items = [userItem(1), replyItem(2, '改好了'), userItem(3)];
    const { agents, clipboard } = await showChat(liveWith(items, { agent }), {
      failures: { cancel: new Error('停不下来') },
    });
    const release = agents.hold('cancel');
    await page.getByRole('button', { name: '停止' }).first().click();
    await page.getByRole('button', { name: '拷贝', exact: true }).click();
    release();
    await expect.poll(() => clipboard.writes).toEqual(['改好了']);
    await expect.element(page.getByText('停不下来')).toBeVisible();
  });

  test('渲染器交来的拷贝也经模型写进剪贴板', async () => {
    const { clipboard } = await showChat(liveWith([userItem(1, '我发的那句'), replyItem(2)]), {
      itemView: CopyableItem,
    });
    await page.getByRole('button', { name: COPY_ITEM }).first().click();
    await expect.poll(() => clipboard.writes).toEqual(['我发的那句']);
  });

  test.each([
    { code: 'UNAVAILABLE', said: '没能拷贝：这里用不了系统剪贴板' },
    {
      code: 'PERMISSION_DENIED',
      said: '没能拷贝：浏览器不让写剪贴板，检查剪贴板权限、让窗口在前台后再拷贝一次',
    },
    { code: 'INTERNAL', said: '没能拷贝：写剪贴板出错了，再拷贝一次试试' },
  ] as const)('写不进去（$code）时输入框上方说清楚；再拷贝成了就不说了', async ({ code, said }) => {
    const { clipboard } = await showChat(liveWith([userItem(1), replyItem(2, '改好了')]));
    clipboard.failNext(code);
    const copy = page.getByRole('button', { name: '拷贝', exact: true });
    await copy.click();
    await expect.element(page.getByRole('alert').getByText(said)).toBeVisible();
    await copy.click();
    await expect.poll(() => clipboard.writes).toEqual(['改好了', '改好了']);
    await expect.element(page.getByText(said)).not.toBeInTheDocument();
  });
});

function elementOf(locator: Locator): HTMLElement {
  const element = locator.element();
  if (!(element instanceof HTMLElement)) {
    throw new Error('找到的不是页面元素');
  }
  return element;
}

function isTruncated(element: HTMLElement): boolean {
  return element.scrollWidth > element.clientWidth;
}

function userSelectOf(element: Element | null): string | null {
  return element === null ? null : getComputedStyle(element).userSelect;
}

/** 界面字号是 `uiFontSize` 时外观运行时贴的那几个字号令牌：经测试外观按真的公式算，公式改了这里跟着变。 */
function sizeTokensAt(uiFontSize: number) {
  const config = createMemoryConfig();
  config.write('appearance', { uiFontSize });
  const { text, rows } = createTestAppearance({ config }).appearance.current();
  return { uiFontSize, textSm: text.sm, textXs: text.xs, row: rows.regular };
}

const UI_SIZE_TOKENS = [FONT_SIZE_LIMITS.ui.min, FONT_SIZE_LIMITS.ui.max].map(sizeTokensAt);
// 一段按钮左右内边距加起来
const SEGMENT_PADDING = 14;

/** 在根上贴一组字号令牌，盖过默认外观；返回撤掉的函数。 */
function applySizeTokens(tokens: (typeof UI_SIZE_TOKENS)[number]): () => void {
  const root = document.documentElement;
  root.style.setProperty('--oa-text-sm', `${tokens.textSm}px`);
  root.style.setProperty('--oa-text-xs', `${tokens.textXs}px`);
  root.style.setProperty('--oa-row', `${tokens.row}px`);
  return () => {
    ['--oa-text-sm', '--oa-text-xs', '--oa-row'].forEach((name) => root.style.removeProperty(name));
  };
}

function longSupplierOf(): ProviderInfo {
  return customSupplierOf({
    label: 'GLM 走 OpenCodeBay 的中转（按量计费）',
    models: [
      {
        id: 'glm-5',
        label: 'GLM 5.4 (1M)',
        isDefault: true,
        thinkingOptions: [],
        defaultThinkingOptionId: null,
      },
    ],
  });
}

const ON_LONG_SUPPLIER = { provider: 'glm-relay', model: 'glm-5', thinkingOptionId: null };
// 模型提供方最少留的宽，按它自己的字号算（按钮的宽连内边距算）
const SUPPLIER_FLOOR_EM = 4.5;

describe('窄卡和拖选（需求 0155）', () => {
  const NARROW_CARD = 330;
  const MEDIUM_CARD = 520;
  // 再窄一点（输入框 405 像素以下提供方整段收起，这个宽度还在上面）
  const TIGHT_CARD = 460;
  // 一行的高度上限：折成两行就超过它
  const ONE_LINE_HEIGHT = 32;

  test('中等宽度放不下时先截模型提供方，模型名完整', async () => {
    await showChat(draftWith({ choice: ON_LONG_SUPPLIER }), {
      providers: [...providersOf(), longSupplierOf()],
      width: MEDIUM_CARD,
    });
    await expect.element(segment('模型')).toHaveTextContent('GLM 5.4 (1M)');
    const supplierName = elementOf(segment('模型提供方').getByText(/OpenCodeBay/u));
    const modelName = elementOf(segment('模型').getByText('GLM 5.4 (1M)'));
    expect(isTruncated(supplierName)).toBe(true);
    expect(isTruncated(modelName)).toBe(false);
  });

  test('两段都放不下：模型提供方停在 4.5em 不再缩，接着才截模型名', async () => {
    const supplier = longSupplierOf();
    const longModelName = 'GLM 5.4 Air Preview (1M context window)';
    const [model] = supplier.models;
    if (model === undefined) {
      throw new Error('测试用的模型提供方没有模型');
    }
    await showChat(draftWith({ choice: ON_LONG_SUPPLIER }), {
      providers: [...providersOf(), { ...supplier, models: [{ ...model, label: longModelName }] }],
      width: TIGHT_CARD,
    });
    await expect.element(segment('模型')).toHaveTextContent(longModelName);
    const supplierSegment = elementOf(segment('模型提供方'));
    const floor = SUPPLIER_FLOOR_EM * Number.parseFloat(getComputedStyle(supplierSegment).fontSize);
    expect(Math.abs(supplierSegment.getBoundingClientRect().width - floor)).toBeLessThanOrEqual(1);
    expect(isTruncated(elementOf(segment('模型').getByText(longModelName)))).toBe(true);
  });

  test.each(UI_SIZE_TOKENS)(
    '界面字号 $uiFontSize：放不下时也是先截模型提供方，模型名截了的话提供方已经缩到最短',
    async (tokens) => {
      const restore = applySizeTokens(tokens);
      try {
        await showChat(draftWith({ choice: ON_LONG_SUPPLIER }), {
          providers: [...providersOf(), longSupplierOf()],
          width: MEDIUM_CARD,
        });
        await expect.element(segment('模型')).toHaveTextContent('GLM 5.4 (1M)');
        const supplierName = elementOf(segment('模型提供方').getByText(/OpenCodeBay/u));
        const modelName = elementOf(segment('模型').getByText('GLM 5.4 (1M)'));
        expect(isTruncated(supplierName)).toBe(true);
        // 模型名截了的话，提供方得已经缩到最短：4.5em（按钮的宽连内边距算）
        const shortest = (tokens.textSm * 9) / 2;
        const supplierWidth = elementOf(segment('模型提供方')).getBoundingClientRect().width;
        const isSupplierShrunkFirst = !isTruncated(modelName) || supplierWidth <= shortest + 1;
        expect(isSupplierShrunkFirst).toBe(true);
      } finally {
        restore();
      }
    },
  );

  test('短的模型提供方（官方）按字宽，后面不多出空白', async () => {
    await showChat(draftWith(), { width: WIDE_CARD });
    const official = segment('模型提供方');
    await expect.element(official).toHaveTextContent('官方');
    const labelWidth = elementOf(official.getByText('官方')).getBoundingClientRect().width;
    const segmentWidth = elementOf(official).getBoundingClientRect().width;
    expect(Math.abs(segmentWidth - (labelWidth + SEGMENT_PADDING))).toBeLessThanOrEqual(1);
  });

  test('窄卡里在跑那一轮底下一行不折：「停止」「分叉到现在」只留图标，按名字照样找得到，停上去有提示', async () => {
    const agent = agentOf({ status: 'running' });
    await showChat(liveWith([userItem(1)], { agent }), { width: NARROW_CARD });
    const stop = page.getByRole('button', { name: /停止.*Esc/u });
    const fork = page.getByRole('button', { name: '分叉到现在' });
    await expect.element(stop).toBeVisible();
    await expect.element(fork).toBeVisible();
    await expect.element(stop).toHaveAttribute('title', '停止（Esc）');
    expect(elementOf(fork).title).not.toBe('');
    const footer = elementOf(stop).parentElement;
    expect(footer?.getBoundingClientRect().height).toBeLessThanOrEqual(ONE_LINE_HEIGHT);
    expect(elementOf(stop.getByText('停止')).getBoundingClientRect().width).toBeLessThanOrEqual(1);
    expect(
      elementOf(fork.getByText('分叉到现在')).getBoundingClientRect().width,
    ).toBeLessThanOrEqual(1);
  });

  test('卡够宽时按钮上的字照常显示', async () => {
    const agent = agentOf({ status: 'running' });
    await showChat(liveWith([userItem(1)], { agent }), { width: WIDE_CARD });
    const fork = page.getByRole('button', { name: '分叉到现在' });
    await expect.element(fork).toBeVisible();
    expect(elementOf(fork.getByText('分叉到现在')).getBoundingClientRect().width).toBeGreaterThan(
      1,
    );
  });

  test('拖着选回复时 agent对话框自己的按钮、回合尾巴、输入区那几排的字不跟着选上，回复正文照旧能选', async () => {
    await showChat(liveWith([userItem(1), replyItem(2)]));
    const copy = page.getByRole('button', { name: '拷贝', exact: true }).last();
    await expect.element(copy).toBeVisible();
    expect(userSelectOf(elementOf(copy))).toBe('none');
    expect(userSelectOf(elementOf(copy).parentElement)).toBe('none');
    expect(userSelectOf(elementOf(page.getByRole('button', { name: '附件' })))).toBe('none');
    expect(userSelectOf(elementOf(page.getByText('回复 2')))).not.toBe('none');
  });

  test('回复里对话内容显示插件画的按钮（比如文件小签）照旧能选：agent对话框不管别的插件里的东西', async () => {
    await showChat(liveWith([userItem(1), replyItem(2, 'src/app.ts')]), {
      itemView: CopyableItem,
    });
    const drawnByRenderer = page.getByRole('button', { name: COPY_ITEM }).last();
    await expect.element(drawnByRenderer).toBeVisible();
    expect(userSelectOf(elementOf(drawnByRenderer))).not.toBe('none');
  });
});
