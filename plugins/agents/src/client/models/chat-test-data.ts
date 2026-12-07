import {
  agentIdSchema,
  chatItemSchema,
  hostIdSchema,
  workspaceIdSchema,
  type Agent,
  type AgentMetric,
  type ChatItem,
  type Conversation,
  type LocalUserMessage,
  type ProviderInfo,
  type ToolDetail,
} from '@openatelier/sdk';
import { QUIET_AGENT_FIELDS } from './quiet-agent-fields.ts';

// 单测用的对话、条目和 CLI：只填对话卡要看的字段，其余给个能过 schema 的值

/** 测试里的 host。 */
export const TEST_HOST = hostIdSchema.parse('host-1');
/** 测试用的主目录。 */
export const TEST_HOME = '/data/tester';
/** 测试里的对话。 */
export const TEST_AGENT_ID = agentIdSchema.parse('00000000-0000-4000-8000-000000000001');
/** 分叉出来的那个新对话（假的 `fork` 回的草稿）。 */
export const FORKED_AGENT_ID = agentIdSchema.parse('00000000-0000-4000-8000-000000000042');
/** 测试里的目录。 */
export const TEST_WORKSPACE = workspaceIdSchema.parse('ws-repo');

const START_MS = Date.parse('2026-12-05T12:00:00Z');
const SECOND_MS = 1000;
const EPOCH = 'epoch-1';

/** 第 `seq` 条的公共字段：时间按序号往后推一秒。 */
function base(seq: number) {
  return {
    id: `seq:${seq}`,
    provider: 'claude',
    turnId: null,
    at: new Date(START_MS + seq * SECOND_MS).toISOString(),
    position: { epoch: EPOCH, seqStart: seq, seqEnd: seq },
  };
}

/** 自己发的消息。 */
export function userItem(seq: number, text = `问题 ${seq}`): ChatItem {
  return { ...base(seq), kind: 'message.user', data: { text, messageId: `m-${seq}` } };
}

/** agent 的回复；给了统计就是一轮的尾巴。 */
export function replyItem(
  seq: number,
  text = `回复 ${seq}`,
  turnMetrics: AgentMetric[] = [],
): ChatItem {
  return { ...base(seq), kind: 'message.assistant', data: { text }, turnMetrics };
}

/** 思考。 */
export function reasoningItem(seq: number): ChatItem {
  return { ...base(seq), kind: 'reasoning', data: { text: '想一想' } };
}

const DETAILS = {
  read: { type: 'read', filePath: '/repo/a.ts' },
  search: { type: 'search', query: 'TODO' },
  edit: { type: 'edit', filePath: '/repo/a.ts', unifiedDiff: '+a\n-b' },
  shell: { type: 'shell', command: 'pnpm test' },
  plan: { type: 'plan', text: '1. 先读' },
  subAgent: { type: 'sub_agent', description: '查三家怎么做的' },
  unknown: { type: 'unknown', input: null, output: null },
} as const satisfies Record<string, ToolDetail>;

type DetailName = keyof typeof DETAILS;

const KIND_BY_DETAIL: Readonly<Record<DetailName, ChatItem['kind']>> = {
  read: 'tool.read',
  search: 'tool.search',
  edit: 'tool.edit',
  shell: 'tool.shell',
  plan: 'tool.plan',
  subAgent: 'tool.subAgent',
  unknown: 'tool.unknown',
};

/** 一次工具调用。 */
export function toolItem(
  seq: number,
  detail: DetailName,
  status: 'running' | 'completed' | 'failed' = 'completed',
): ChatItem {
  const data = {
    callId: `call-${seq}`,
    name: detail,
    status,
    error: null,
    detail: DETAILS[detail],
  };
  // 种类和细节按表拼出来，再按协议的 schema 校验一遍：联合类型没法从表推出来
  return chatItemSchema.parse({ ...base(seq), kind: KIND_BY_DETAIL[detail], data });
}

/** 自己刚发、还没回声的消息。 */
export function localItem(text: string): LocalUserMessage {
  return {
    id: `local:${text}`,
    kind: 'message.user',
    at: new Date(START_MS).toISOString(),
    position: null,
    data: { text, messageId: `local-${text}` },
    delivery: 'sending',
  };
}

/** 一个对话：默认空闲，可以改其中几项。 */
export function agentOf(overrides: Partial<Agent> = {}): Agent {
  const time = new Date(START_MS).toISOString();
  return {
    id: TEST_AGENT_ID,
    workspaceId: TEST_WORKSPACE,
    cwd: '/repo',
    provider: 'claude',
    model: 'opus',
    thinkingOptionId: 'high',
    currentModeId: 'default',
    availableModes: [],
    status: 'idle',
    title: '修复登录页闪烁',
    createdAt: time,
    updatedAt: time,
    lastUserMessageAt: time,
    ...QUIET_AGENT_FIELDS,
    ...overrides,
  };
}

// 官方提供方：属于和自己同名的 CLI，没有说明
function officialOf(cli: 'claude' | 'codex') {
  return { id: cli, cli, source: 'official', description: null } as const;
}

/** 两个 CLI：claude 有两个模型、codex 有一个；可以改其中几项。 */
export function providersOf(
  overrides: Partial<Record<'claude' | 'codex', Partial<ProviderInfo>>> = {},
) {
  const thinking = [
    { id: 'low', label: '低' },
    { id: 'high', label: '高' },
  ];
  const claude: ProviderInfo = {
    ...officialOf('claude'),
    label: 'Claude Code',
    status: 'ready',
    error: null,
    defaultModeId: 'default',
    modes: [
      { id: 'default', label: '默认权限' },
      { id: 'bypassPermissions', label: '跳过所有权限' },
    ],
    models: [
      {
        id: 'opus',
        label: 'Opus',
        isDefault: true,
        thinkingOptions: thinking,
        defaultThinkingOptionId: 'high',
      },
      {
        id: 'haiku',
        label: 'Haiku',
        isDefault: false,
        thinkingOptions: [],
        defaultThinkingOptionId: null,
      },
    ],
    ...overrides.claude,
  };
  const codex: ProviderInfo = {
    ...officialOf('codex'),
    label: 'Codex',
    status: 'ready',
    error: null,
    defaultModeId: 'auto',
    modes: [{ id: 'auto', label: '自动' }],
    models: [
      {
        id: 'gpt',
        label: 'GPT',
        isDefault: true,
        thinkingOptions: thinking,
        defaultThinkingOptionId: 'low',
      },
    ],
    ...overrides.codex,
  };
  return [claude, codex];
}

/** 自己配的一个模型提供方（claude 下的中转），可以改其中几项。 */
export function customSupplierOf(patch: Partial<ProviderInfo> = {}): ProviderInfo {
  return {
    id: 'glm-relay',
    label: 'GLM 中转',
    cli: 'claude',
    source: 'custom',
    description: '智谱 GLM，走中转',
    status: 'ready',
    error: null,
    defaultModeId: 'default',
    modes: [{ id: 'default', label: '默认权限' }],
    models: [
      {
        id: 'glm-5',
        label: 'GLM-5',
        isDefault: true,
        thinkingOptions: [],
        defaultThinkingOptionId: null,
      },
    ],
    ...patch,
  };
}

/** 一个对话的共享数据：默认后台有、还没拿到条目，可以改其中几项。 */
export function conversationOf(patch: Partial<Conversation> = {}): Conversation {
  return {
    hostId: TEST_HOST,
    agentId: TEST_AGENT_ID,
    phase: 'live',
    agent: null,
    window: {
      epoch: null,
      items: [],
      start: null,
      end: null,
      hasOlder: false,
      isLoadingOlder: false,
    },
    queue: null,
    backgroundWork: null,
    subagents: null,
    draft: { text: '', attachments: [], workspaceId: null, choice: null },
    stagedSwitch: null,
    sync: 'idle',
    ...patch,
  };
}
