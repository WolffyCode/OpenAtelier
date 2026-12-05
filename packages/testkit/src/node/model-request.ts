/**
 * 假模型接口收到的请求长什么样、怎么从请求体里认出「这是一个对话回合」。
 * 只认两种线上格式：Anthropic Messages（claude 用）和 OpenAI Responses（codex 用）。
 */

/** 请求打到的是哪个接口。 */
export type ModelApi =
  'anthropic-messages' | 'anthropic-count-tokens' | 'openai-responses' | 'model-list' | 'other';

/** 假模型接口收到的一次请求。只记请求体，不记请求头：请求头里带着密钥。 */
export interface RecordedModelRequest {
  /** 这个接口进程收到的第几个请求，从 0 起。 */
  readonly index: number;
  readonly api: ModelApi;
  readonly method: string;
  readonly path: string;
  /** 解析过的请求体；不是 JSON 时是原文。 */
  readonly body: unknown;
  /** 请求体原文，按文字断言模型看到了什么时用它。 */
  readonly bodyText: string;
  readonly isStreaming: boolean;
  /** 最后一条用户消息里的文字；最后一条是工具结果、或者根本没有用户消息时是空字符串。 */
  readonly lastUserText: string;
  /** 请求里给模型的工具名。 */
  readonly toolNames: readonly string[];
}

const ANTHROPIC_MESSAGES_PATH = '/v1/messages';
const ANTHROPIC_COUNT_TOKENS_PATH = '/v1/messages/count_tokens';
const RESPONSES_PATH_SUFFIX = '/responses';
const MODEL_LIST_PATH_SUFFIX = '/models';
const ANTHROPIC_TOOL_RESULT = 'tool_result';
const RESPONSES_TOOL_OUTPUT = 'function_call_output';
const USER_ROLE = 'user';
const SYSTEM_ROLE = 'system';

function fieldOf(value: unknown, key: string): unknown {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  return Object.entries(value).find(([entryKey]) => entryKey === key)?.[1];
}

function listOf(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

// 按路径认接口；查询串不算
function classifyModelApi(method: string, path: string): ModelApi {
  const pathname = path.split('?')[0] ?? path;
  if (pathname === ANTHROPIC_COUNT_TOKENS_PATH) {
    return 'anthropic-count-tokens';
  }
  if (method === 'POST' && pathname === ANTHROPIC_MESSAGES_PATH) {
    return 'anthropic-messages';
  }
  if (method === 'POST' && pathname.endsWith(RESPONSES_PATH_SUFFIX)) {
    return 'openai-responses';
  }
  if (method === 'GET' && pathname.endsWith(MODEL_LIST_PATH_SUFFIX)) {
    return 'model-list';
  }
  return 'other';
}

// Anthropic 的用户消息：content 是字符串，或者一串块；带工具结果的那条是工具执行完回来的续写
function anthropicUserText(message: unknown): string {
  const content = fieldOf(message, 'content');
  if (typeof content === 'string') {
    return content;
  }
  const blocks = listOf(content);
  const isToolContinuation = blocks.some(
    (block) => fieldOf(block, 'type') === ANTHROPIC_TOOL_RESULT,
  );
  if (isToolContinuation) {
    return '';
  }
  return blocks.map((block) => textOf(fieldOf(block, 'text'))).join('\n');
}

// Responses 的输入项：用户消息的 content 是字符串或一串 input_text；工具输出是单独一项
function responsesUserText(item: unknown): string {
  const content = fieldOf(item, 'content');
  if (typeof content === 'string') {
    return content;
  }
  return listOf(content)
    .map((part) => textOf(fieldOf(part, 'text')))
    .join('\n');
}

// 两家都可能在对话末尾再放一条 system 角色的消息（claude 2.1 起把环境说明放在那），它不算对话的一轮
function lastConversationEntry(entries: readonly unknown[]): unknown {
  return entries.findLast((entry) => fieldOf(entry, 'role') !== SYSTEM_ROLE);
}

function lastUserTextOf(api: ModelApi, body: unknown): string {
  if (api === 'anthropic-messages') {
    const last = lastConversationEntry(listOf(fieldOf(body, 'messages')));
    return fieldOf(last, 'role') === USER_ROLE ? anthropicUserText(last) : '';
  }
  if (api === 'openai-responses') {
    const last = lastConversationEntry(listOf(fieldOf(body, 'input')));
    const isUserMessage =
      fieldOf(last, 'role') === USER_ROLE && fieldOf(last, 'type') !== RESPONSES_TOOL_OUTPUT;
    return isUserMessage ? responsesUserText(last) : '';
  }
  return '';
}

function toolNamesOf(body: unknown): string[] {
  return listOf(fieldOf(body, 'tools'))
    .map((tool) => textOf(fieldOf(tool, 'name')))
    .filter((name) => name.length > 0);
}

function parseBody(bodyText: string): unknown {
  if (bodyText.length === 0) {
    return undefined;
  }
  try {
    return JSON.parse(bodyText);
  } catch {
    // 不是 JSON 的请求体照原文记下，断言时看 bodyText
    return bodyText;
  }
}

/** 把收到的一次请求整理成记录。 */
export function recordModelRequest(input: {
  readonly index: number;
  readonly method: string;
  readonly path: string;
  readonly bodyText: string;
}): RecordedModelRequest {
  const api = classifyModelApi(input.method, input.path);
  const body = parseBody(input.bodyText);
  return {
    index: input.index,
    api,
    method: input.method,
    path: input.path,
    body,
    bodyText: input.bodyText,
    isStreaming: fieldOf(body, 'stream') === true,
    lastUserText: lastUserTextOf(api, body),
    toolNames: toolNamesOf(body),
  };
}
