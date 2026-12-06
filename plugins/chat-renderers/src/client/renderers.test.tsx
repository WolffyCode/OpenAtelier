import '@openatelier/ui/theme.css';
import {
  agentIdSchema,
  hostIdSchema,
  type ChatItem,
  type ChatSessionInfo,
  type PermissionRequest,
} from '@openatelier/sdk';
import { createTestChatRenderers } from '@openatelier/testkit';
import {
  ChatItemSlot,
  LocaleProvider,
  PendingRequestSlot,
  type ChatItemActions,
  type PendingRequestActions,
} from '@openatelier/ui';
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, describe, expect, onTestFinished, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import * as chatRenderers from './index.ts';

const LOCALE = 'zh-CN';
const SESSION: ChatSessionInfo = {
  hostId: hostIdSchema.parse('host-a'),
  agentId: agentIdSchema.parse('00000000-0000-4000-8000-000000000001'),
  cli: 'claude',
  model: 'opus',
  cwd: '/repo',
  isDraft: false,
};
const BASE = {
  provider: 'claude',
  turnId: 't1',
  at: '2026-12-05T00:00:00.000Z',
  position: { epoch: 'e1', seqStart: 1, seqEnd: 1 },
} as const;

let scope = createTestChatRenderers().registry.createScope();

beforeEach(async () => {
  const renderers = createTestChatRenderers();
  await renderers.install(chatRenderers);
  scope = renderers.registry.createScope();
});

// 每个用例画进页面里的一块；用例结束时卸掉
function show(element: ReactNode): HTMLElement {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.body.appendChild(document.createElement('section'));
  const root = createRoot(host);
  act(() => root.render(<LocaleProvider locale={LOCALE}>{element}</LocaleProvider>));
  onTestFinished(() => act(() => root.unmount()));
  return host;
}

function renderItem(item: ChatItem, options: { isStreaming?: boolean; isExpanded?: boolean } = {}) {
  const copy = vi.fn<ChatItemActions['copy']>();
  const setExpanded = vi.fn<ChatItemActions['setExpanded']>();
  const actions: ChatItemActions = { copy, setExpanded };
  const container = show(
    <ChatItemSlot
      scope={scope}
      item={item}
      session={SESSION}
      isStreaming={options.isStreaming ?? false}
      isExpanded={options.isExpanded ?? false}
      actions={actions}
    />,
  );
  return { copy, setExpanded, container };
}

function requestActions() {
  return {
    approve: vi.fn<PendingRequestActions['approve']>(),
    deny: vi.fn<PendingRequestActions['deny']>(),
    answer: vi.fn<PendingRequestActions['answer']>(),
  };
}

function renderRequest(request: PermissionRequest) {
  const actions = requestActions();
  show(<PendingRequestSlot scope={scope} request={request} session={SESSION} actions={actions} />);
  return actions;
}

function toolItem(detail: Extract<ChatItem, { kind: 'tool.edit' }>['data']['detail']): ChatItem {
  return {
    ...BASE,
    id: 'seq:2',
    kind: 'tool.edit',
    data: { callId: 'c1', name: 'Edit', status: 'completed', error: null, detail },
  };
}

function shell(status: 'running' | 'completed' | 'failed', exitCode: number | null): ChatItem {
  return {
    ...BASE,
    id: `seq:${status}`,
    kind: 'tool.shell',
    data: {
      callId: status,
      name: 'Bash',
      status,
      error: status === 'failed' ? { message: '超时' } : null,
      detail: { type: 'shell', command: `pnpm test --${status}`, output: '全过了', exitCode },
    },
  };
}

function toolData<Detail>(name: string, detail: Detail) {
  return { callId: name, name, status: 'completed' as const, error: null, detail };
}

describe('消息和思考', () => {
  test('自己的消息是气泡，悬停出复制；复制交给框架', async () => {
    const { copy } = renderItem({
      ...BASE,
      id: 'seq:1',
      kind: 'message.user',
      data: { text: '你好', messageId: 'm1' },
    });

    await expect.element(page.getByText('你好')).toBeVisible();
    await page.getByText('你好').hover();
    await page.getByRole('button', { name: '复制' }).click();
    expect(copy).toHaveBeenCalledWith('你好');
  });

  test('回复按 Markdown 画；正在出字时末尾有光标', async () => {
    const { container } = renderItem(
      {
        ...BASE,
        id: 'seq:1',
        kind: 'message.assistant',
        data: { text: '改好了：\n\n- **加项目**\n- `pick()`' },
      },
      { isStreaming: true },
    );

    await expect.element(page.getByText('加项目')).toBeVisible();
    expect(container.querySelector('strong')?.textContent).toBe('加项目');
    expect(container.querySelector('code')?.textContent).toBe('pick()');
    expect(container.querySelectorAll('li')).toHaveLength(2);
    expect(container.querySelector('[class*="caret"]')).not.toBeNull();
  });

  test('思考折成一行；正在想时写「在思考…」；点了交给框架展开', async () => {
    const item: ChatItem = {
      ...BASE,
      id: 'seq:1',
      kind: 'reasoning',
      data: { text: '先看看代码' },
    };
    const { setExpanded } = renderItem(item, { isStreaming: true });

    await expect.element(page.getByText('在思考…')).toBeVisible();
    expect(page.getByText('先看看代码').elements()).toHaveLength(0);
    await page.getByRole('button', { name: '在思考…' }).click();
    expect(setExpanded).toHaveBeenCalledWith(true);
  });

  test('展开的思考显示全文', async () => {
    renderItem(
      { ...BASE, id: 'seq:1', kind: 'reasoning', data: { text: '先看看代码' } },
      { isExpanded: true },
    );

    await expect.element(page.getByText('思考过程')).toBeVisible();
    await expect.element(page.getByText('先看看代码')).toBeVisible();
  });
});

describe('工具调用', () => {
  test('改文件：一行「改 文件 +加 −删」，展开看 diff', async () => {
    renderItem(
      toolItem({
        type: 'edit',
        filePath: 'src/a.ts',
        unifiedDiff: '--- a\n+++ b\n@@\n-old\n+new\n+more',
      }),
      {
        isExpanded: true,
      },
    );

    await expect.element(page.getByText('src/a.ts')).toBeVisible();
    await expect.element(page.getByText('+2')).toBeVisible();
    await expect.element(page.getByText('−1')).toBeVisible();
    await expect.element(page.getByText('+more')).toBeVisible();
  });

  test('只给了改前改后也能拼出 diff', async () => {
    renderItem(toolItem({ type: 'edit', filePath: 'b.ts', oldString: 'x', newString: 'y' }), {
      isExpanded: true,
    });

    await expect.element(page.getByText('-x')).toBeVisible();
    await expect.element(page.getByText('+y')).toBeVisible();
  });

  test('跑命令：带退出码，展开看命令和输出；正在跑的转圈，失败的标红', async () => {
    renderItem(shell('completed', 0), { isExpanded: true });
    renderItem(shell('running', null));
    renderItem(shell('failed', null), { isExpanded: true });

    await expect.element(page.getByText('· 退出码 0')).toBeVisible();
    await expect.element(page.getByText(/\$ pnpm test --completed\n全过了/u)).toBeVisible();
    await expect.element(page.getByText('· 失败')).toBeVisible();
    await expect.element(page.getByText(/"message": "超时"/u)).toBeVisible();
    expect(document.querySelectorAll('[class*="spinner"]')).toHaveLength(1);
  });

  test('读、搜、取、子 agent、认不出的工具都有一行', async () => {
    const expanded = { isExpanded: true };
    renderItem(
      {
        ...BASE,
        id: 'seq:read',
        kind: 'tool.read',
        data: toolData('Read', { type: 'read', filePath: 'README.md', content: '# 标题' }),
      },
      expanded,
    );
    renderItem(
      {
        ...BASE,
        id: 'seq:search',
        kind: 'tool.search',
        data: toolData('Grep', { type: 'search', query: 'pick(', filePaths: ['a.ts', 'b.ts'] }),
      },
      expanded,
    );
    renderItem({
      ...BASE,
      id: 'seq:fetch',
      kind: 'tool.fetch',
      data: toolData('WebFetch', { type: 'fetch', url: 'https://example.com' }),
    });
    renderItem({
      ...BASE,
      id: 'seq:sub',
      kind: 'tool.subAgent',
      data: toolData('Task', { type: 'sub_agent', description: '查资料' }),
    });
    renderItem({
      ...BASE,
      id: 'seq:unknown',
      kind: 'tool.unknown',
      data: toolData('mcp__x__y', { type: 'unknown', input: { a: 1 }, output: null }),
    });

    await expect.element(page.getByText('README.md')).toBeVisible();
    await expect.element(page.getByText('# 标题')).toBeVisible();
    await expect.element(page.getByText(/a\.ts\nb\.ts/u)).toBeVisible();
    await expect.element(page.getByText('https://example.com')).toBeVisible();
    await expect.element(page.getByText('查资料')).toBeVisible();
    await expect.element(page.getByText('mcp__x__y')).toBeVisible();
  });
});

function questionItem(id: string, answers: (string | null)[] | null): ChatItem {
  const questions = [{ question: '用哪个库？', header: '库', options: [], multiSelect: false }];
  return {
    ...BASE,
    id,
    kind: 'tool.question',
    data: {
      callId: 'call-q',
      name: 'AskUserQuestion',
      status: 'completed',
      error: null,
      detail: { questions, answers },
    },
  };
}

describe('提问', () => {
  test('问过的问题折成一行「问了 N 个问题 · 已回答」，点开看每个问题和回答；还没答的写「还没回答」', async () => {
    const { setExpanded } = renderItem(questionItem('seq:7', ['zod']), { isExpanded: true });
    await expect.element(page.getByText('问了 1 个问题 · 已回答')).toBeVisible();
    await expect.element(page.getByText('用哪个库？')).toBeVisible();
    await expect.element(page.getByText('zod')).toBeVisible();
    await page.getByRole('button', { name: /问了 1 个问题/u }).click();
    expect(setExpanded).toHaveBeenCalledWith(false);
    renderItem(questionItem('seq:8', null));
    await expect.element(page.getByText('问了 1 个问题 · 还没回答')).toBeVisible();
  });
});

function ownMessage(id: string, text: string): ChatItem {
  return { ...BASE, id, kind: 'message.user', data: { text, messageId: id } };
}

test('自己发的话太长先收起，点「展开」看全部；短的没有这个按钮', async () => {
  const long = Array.from({ length: 12 }, (_, index) => `第 ${index} 行`).join('\n');
  const { setExpanded } = renderItem(ownMessage('seq:1', long));
  await page.getByRole('button', { name: '展开' }).click();
  expect(setExpanded).toHaveBeenCalledWith(true);
  renderItem(ownMessage('seq:2', '短的'));
  await expect.element(page.getByText('短的')).toBeVisible();
  expect(page.getByRole('button', { name: '展开' }).elements()).toHaveLength(1);
});

describe('别的条目', () => {
  test('任务清单、错误、通知、压缩、换提供方、计划', async () => {
    renderItem({
      ...BASE,
      id: 'seq:1',
      kind: 'todo',
      data: {
        items: [
          { text: '读代码', completed: true },
          { text: '改代码', completed: false, status: 'in_progress' },
        ],
      },
    });
    renderItem({ ...BASE, id: 'seq:2', kind: 'error', data: { message: '额度用完了' } });
    renderItem({
      ...BASE,
      id: 'seq:3',
      kind: 'notification',
      data: { level: 'warning', message: '快满了' },
    });
    renderItem({
      ...BASE,
      id: 'seq:4',
      kind: 'compaction',
      data: { status: 'completed', preTokens: 180000 },
    });
    renderItem({
      ...BASE,
      id: 'seq:5',
      kind: 'providerSwitch',
      data: {
        fromProvider: 'claude',
        toProvider: 'codex',
        fromModel: 'opus',
        toModel: null,
        context: { includedItems: 18, truncated: true, charCount: 23000, budgetChars: 100000 },
      },
    });
    renderItem({
      ...BASE,
      id: 'seq:6',
      kind: 'tool.plan',
      data: {
        callId: 'p',
        name: 'ExitPlanMode',
        status: 'completed',
        error: null,
        detail: { type: 'plan', text: '1. **先**读' },
      },
    });

    await expect.element(page.getByText('任务 1/2')).toBeVisible();
    await expect.element(page.getByText('额度用完了')).toBeVisible();
    await expect.element(page.getByText('快满了')).toBeVisible();
    await expect.element(page.getByText('压缩了上下文（之前 180000 tokens）')).toBeVisible();
    await expect
      .element(
        page.getByText(
          '已从 claude · opus 切换到 codex · 带过去 18 条上下文（23000 / 100000 字），更早的省略了',
        ),
      )
      .toBeVisible();
    await expect.element(page.getByText('提议的计划')).toBeVisible();
  });
});

describe('待处理请求', () => {
  test('权限：标题、目录、命令原文；没带按钮时给拒绝、允许一次', async () => {
    const actions = renderRequest({
      id: 'p1',
      provider: 'claude',
      name: 'Bash',
      kind: 'tool',
      detail: { type: 'shell', command: 'rm -rf dist' },
    });

    await expect.element(page.getByText('要运行命令')).toBeVisible();
    await expect.element(page.getByText('在 /repo 里')).toBeVisible();
    await expect.element(page.getByText('rm -rf dist')).toBeVisible();
    await page.getByRole('button', { name: '允许一次' }).click();
    await page.getByRole('button', { name: '拒绝' }).click();
    expect(actions.approve).toHaveBeenCalledWith();
    expect(actions.deny).toHaveBeenCalledWith();
  });

  test('请求自带按钮时照它的：允许带上按钮 id，拒绝的就拒绝', async () => {
    const actions = renderRequest({
      id: 'p2',
      provider: 'claude',
      name: 'Edit',
      kind: 'tool',
      actions: [
        { id: 'deny', label: '不行', behavior: 'deny' },
        { id: 'always', label: '这个对话里都允许', behavior: 'allow', variant: 'secondary' },
        { id: 'once', label: '就这次', behavior: 'allow', variant: 'primary' },
      ],
    });

    const keys = page
      .getByRole('button')
      .elements()
      .map((button) => button.getAttribute('data-request-key'));
    expect(keys).toEqual(['Escape', '2', 'Enter']);
    await page.getByRole('button', { name: '这个对话里都允许' }).click();
    await page.getByRole('button', { name: '不行' }).click();
    expect(actions.approve).toHaveBeenCalledWith('always');
    expect(actions.deny).toHaveBeenCalledOnce();
  });

  test('计划：Markdown，先不做、开始实施', async () => {
    const actions = renderRequest({
      id: 'p3',
      provider: 'claude',
      name: 'ExitPlanMode',
      kind: 'plan',
      detail: { type: 'plan', text: '## 步骤\n\n1. 改 **树**' },
    });

    await expect.element(page.getByText('提议的计划')).toBeVisible();
    await expect.element(page.getByText('树')).toBeVisible();
    await page.getByRole('button', { name: '开始实施' }).click();
    expect(actions.approve).toHaveBeenCalledOnce();
  });

  test('提问：选了才能提交，交回原参数加 answers；也能自己写；不回答就是拒绝', async () => {
    const input = {
      questions: [
        {
          question: '先做哪个？',
          header: '先后',
          options: [{ label: '树' }, { label: '卡' }],
          multiSelect: false,
        },
      ],
    };
    const actions = renderRequest({
      id: 'p4',
      provider: 'claude',
      name: 'AskUserQuestion',
      kind: 'question',
      input,
    });
    const submit = page.getByRole('button', { name: '提交' });

    await expect.element(submit).toBeDisabled();
    await page.getByRole('button', { name: '卡' }).click();
    await page.getByRole('textbox', { name: '其他，自己写' }).fill('都要');
    await submit.click();
    await page.getByRole('button', { name: '不回答' }).click();

    expect(actions.answer).toHaveBeenCalledWith({
      ...input,
      answers: { '先做哪个？': '卡, 都要' },
    });
    expect(actions.deny).toHaveBeenCalledOnce();
  });

  test('提问的格式认不出来时写明，只能不回答', async () => {
    renderRequest({
      id: 'p5',
      provider: 'codex',
      name: 'request_user_input',
      kind: 'question',
      input: { x: 1 },
    });

    await expect.element(page.getByText('这个提问的格式认不出来')).toBeVisible();
    await expect.element(page.getByRole('button', { name: '不回答' })).toBeVisible();
    await expect.element(page.getByRole('button', { name: '提交' })).not.toBeInTheDocument();
  });

  test('几个问题一题一题问：答了才能下一题，能退回上一题，最后一题一起交', async () => {
    const input = {
      questions: [
        {
          question: '滑动要多快？',
          options: [{ label: '0.56 秒 (Recommended)' }, { label: '0.35 秒' }],
          multiSelect: false,
        },
        { question: '哪些要动？', options: [{ label: '输入框' }], multiSelect: true },
      ],
    };
    const actions = renderRequest({
      id: 'p7',
      provider: 'claude',
      name: 'AskUserQuestion',
      kind: 'question',
      input,
    });

    await expect
      .element(page.getByRole('button', { name: /0\.56 秒/u }))
      .toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: '下一题' }).click();
    await expect.element(page.getByText('哪些要动？')).toBeVisible();
    await expect.element(page.getByRole('button', { name: '提交' })).toBeDisabled();
    await page.getByRole('button', { name: '上一题' }).click();
    await expect.element(page.getByText('滑动要多快？')).toBeVisible();
    await page.getByRole('button', { name: '下一题' }).click();
    await page.getByRole('button', { name: /输入框/u }).click();
    await page.getByRole('button', { name: '提交' }).click();
    expect(actions.answer).toHaveBeenCalledWith({
      ...input,
      answers: { '滑动要多快？': '0.56 秒 (Recommended)', '哪些要动？': '输入框' },
    });
  });

  test('切模式和别的请求用权限卡', async () => {
    renderRequest({
      id: 'p6',
      provider: 'claude',
      name: 'mode',
      kind: 'mode',
      description: '想切到计划模式',
    });

    await expect.element(page.getByText('要换模式')).toBeVisible();
    await expect.element(page.getByText('想切到计划模式')).toBeVisible();
  });
});
