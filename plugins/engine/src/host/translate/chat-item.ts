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
import { isQuestionTool, toQuestionDetail } from './question.ts';

type ToolCall = Extract<EngineItem, { type: 'tool_call' }>;
interface KindAndData {
  readonly kind: ChatItem['kind'];
  readonly data: unknown;
}

// 翻条目时遇到认不出、只能退回去的情况往哪记（调用方的日志）
type TranslateLog = (message: string, details: Record<string, unknown>) => void;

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

// 条目的 id 照协议是 `seq:<seqStart>`
function chatItemId(seqStart: number): string {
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

// 提问工具的调用翻成 tool.question；问题列表解析不了就照旧按细节的 type 翻，不弄坏整条流。
// 运行中解析不了不记日志：claude 的入参是一段段流进来的，引擎每收到一段就推一行半截的（0.19.1
// providers/claude/agent.ts 的 handleToolInputDelta），结束时还认不出才是真的认不出
function toolCallContent(item: ToolCall, log: TranslateLog): KindAndData {
  const data = toolItemData(item);
  if (!isQuestionTool(item)) {
    return { kind: TOOL_KINDS[data.detail.type], data };
  }
  const question = toQuestionDetail(item);
  if (question === undefined) {
    if (item.status !== 'running') {
      log('认不出提问工具的问题列表，照普通工具调用翻', { name: item.name, status: item.status });
    }
    return { kind: TOOL_KINDS[data.detail.type], data };
  }
  return { kind: 'tool.question', data: { ...data, detail: question } };
}

// 内部引擎把回合失败（CLI 被杀、崩溃）也记成一条回复，文字是这个前缀加上错误、`code: N`、CLI 的诊断（空行隔开）；
// 它自己的客户端当普通回复画。我们认出来翻成出错条目，界面按出错画。只在这里认前缀，界面不去猜文字
const SYSTEM_ERROR_PREFIX = '[System Error] ';

function assistantContent(text: string): KindAndData {
  if (text.startsWith(SYSTEM_ERROR_PREFIX)) {
    return { kind: 'error', data: { message: text.slice(SYSTEM_ERROR_PREFIX.length) } };
  }
  return { kind: 'message.assistant', data: { text } };
}

type Converter<Type extends EngineItem['type']> = (
  item: Extract<EngineItem, { type: Type }>,
  log: TranslateLog,
) => KindAndData | undefined;

// 每一类引擎条目怎么翻：条目类型和 data。引擎的 plugin 条目不往外送
const CONVERTERS: { readonly [Type in EngineItem['type']]: Converter<Type> } = {
  user_message: (item) => {
    const messageId = item.clientMessageId ?? item.messageId ?? null;
    const images = (item.images ?? []).map(({ fileName, ...stored }) => ({
      ...stored,
      name: fileName,
    }));
    const data =
      images.length === 0 ? { text: item.text, messageId } : { text: item.text, messageId, images };
    return { kind: 'message.user', data };
  },
  assistant_message: (item) => assistantContent(item.text),
  reasoning: (item) => ({ kind: 'reasoning', data: { text: item.text } }),
  tool_call: toolCallContent,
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

function kindAndData<Type extends EngineItem['type']>(
  item: Extract<EngineItem, { type: Type }>,
  log: TranslateLog,
) {
  const convert: Converter<Type> = CONVERTERS[item.type];
  return convert(item, log);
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
 * 提问工具的调用翻成 `tool.question`，认不出时照普通工具调用翻、记进 `log`。
 * @throws 翻出来的条目不合协议时（引擎改了我们读的字段）
 */
export function toChatItem(row: EngineRow, epoch: string, log: TranslateLog): ChatItem | undefined {
  const content = kindAndData(row.item, log);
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
    ...(row.turnMetrics === undefined ? {} : { turnMetrics: row.turnMetrics }),
  });
}
