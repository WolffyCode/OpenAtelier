import {
  chatItemSchema,
  jsonValueSchema,
  toolDetailSchema,
  type ChatItem,
  type JsonValue,
  type ToolDetail,
} from '@openatelier/sdk';
import type { EngineItem } from './engine-shapes.ts';
import type { EngineRow } from './projection.ts';

type ToolCall = Extract<EngineItem, { type: 'tool_call' }>;
interface KindAndData {
  readonly kind: ChatItem['kind'];
  readonly data: unknown;
}

// 引擎工具调用细节的 type → 我们的条目类型
const TOOL_KINDS = {
  shell: 'tool.shell',
  read: 'tool.read',
  edit: 'tool.edit',
  write: 'tool.write',
  search: 'tool.search',
  fetch: 'tool.fetch',
  worktree_setup: 'tool.worktreeSetup',
  sub_agent: 'tool.subAgent',
  plain_text: 'tool.text',
  plan: 'tool.plan',
  unknown: 'tool.unknown',
} as const satisfies Record<ToolDetail['type'], ChatItem['kind']>;

const UNKNOWN_DETAIL: ToolDetail = { type: 'unknown', input: null, output: null };

/** 条目的 id：照协议，`seq:<seqStart>`。 */
export function chatItemId(seqStart: number): string {
  return `seq:${seqStart}`;
}

/**
 * 工具调用的细节：按我们的 schema 解析；引擎新加了我们不认识的种类时落到 `unknown`，由调用方记日志。
 * 返回 `undefined` 表示没认出来。
 */
export function toToolDetail(detail: unknown): ToolDetail | undefined {
  const parsed = toolDetailSchema.safeParse(detail);
  return parsed.success ? parsed.data : undefined;
}

function toJsonError(error: unknown): JsonValue {
  if (error === undefined || error === null) {
    return null;
  }
  const parsed = jsonValueSchema.safeParse(error);
  return parsed.success ? parsed.data : (JSON.stringify(error) ?? null);
}

function toolItemData(item: ToolCall) {
  return {
    callId: item.callId,
    name: item.name,
    status: item.status,
    error: toJsonError(item.error),
    detail: toToolDetail(item.detail) ?? UNKNOWN_DETAIL,
  };
}

type Converter<Type extends EngineItem['type']> = (
  item: Extract<EngineItem, { type: Type }>,
) => KindAndData | undefined;

// 每一类引擎条目怎么翻：条目类型和 data。引擎的 plugin 条目不往外送
const CONVERTERS: { readonly [Type in EngineItem['type']]: Converter<Type> } = {
  user_message: (item) => ({
    kind: 'message.user',
    data: { text: item.text, messageId: item.clientMessageId ?? item.messageId ?? null },
  }),
  assistant_message: (item) => ({ kind: 'message.assistant', data: { text: item.text } }),
  reasoning: (item) => ({ kind: 'reasoning', data: { text: item.text } }),
  tool_call: (item) => {
    const data = toolItemData(item);
    return { kind: TOOL_KINDS[data.detail.type], data };
  },
  todo: (item) => ({ kind: 'todo', data: { items: item.items } }),
  error: (item) => ({ kind: 'error', data: { message: item.message } }),
  notification: (item) => ({
    kind: 'notification',
    data: { level: item.level, message: item.message },
  }),
  compaction: (item) => ({ kind: 'compaction', data: compactionData(item) }),
  provider_switch: (item) => ({ kind: 'providerSwitch', data: providerSwitchData(item) }),
  plugin: () => undefined,
};

function kindAndData<Type extends EngineItem['type']>(item: Extract<EngineItem, { type: Type }>) {
  const convert: Converter<Type> = CONVERTERS[item.type];
  return convert(item);
}

function compactionData(item: Extract<EngineItem, { type: 'compaction' }>) {
  return {
    status: item.status,
    ...(item.trigger === undefined ? {} : { trigger: item.trigger }),
    ...(item.preTokens === undefined ? {} : { preTokens: Math.round(item.preTokens) }),
  };
}

function providerSwitchData(item: Extract<EngineItem, { type: 'provider_switch' }>) {
  return {
    fromProvider: item.fromProvider,
    toProvider: item.toProvider,
    fromModel: item.fromModel ?? null,
    toModel: item.toModel ?? null,
    context: item.context,
  };
}

/**
 * 一行合好的引擎条目 → 协议里的条目，按协议的 schema 校验后返回。引擎插件贡献的条目不往外送，返回 `undefined`。
 * @throws 翻出来的条目不合协议时（引擎改了我们读的字段）
 */
export function toChatItem(row: EngineRow, epoch: string): ChatItem | undefined {
  const content = kindAndData(row.item);
  if (content === undefined) {
    return undefined;
  }
  return chatItemSchema.parse({
    ...content,
    id: chatItemId(row.seqStart),
    provider: row.provider,
    turnId: row.turnId ?? null,
    at: row.timestamp,
    position: { epoch, seqStart: row.seqStart, seqEnd: row.seqEnd },
  });
}
