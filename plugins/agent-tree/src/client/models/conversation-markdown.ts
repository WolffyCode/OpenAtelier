import { formatMessage, type Agent, type ChatItem, type Locale } from '@openatelier/sdk';
import { treeMessages } from '../../../i18n/tree-messages.ts';
import { cliShortNameKeyOf } from './cli-names.ts';

// 把一段对话写成 Markdown（需求 0160）：文件头是标题和几项信息，正文按回合一段段写。只写人看得懂的结果：
// 你说的、agent 回的、用了哪些工具、待办、出错和几种标记；思考过程不写（跟拷贝回复一样只要结果）。

type Text = ReturnType<typeof treeMessages.pick>;
type Speaker = 'you' | 'agent';

// 文件名里不能有的字：路径分隔符、各系统不认的标点；控制字符另按编码挑（见 isControlCharacter）
const UNSAFE_NAME_CHARACTERS = /[\\/:*?"<>|]+/g;
const SPACES = /\s+/g;
const FIRST_PRINTABLE_CODE = 0x20;
const DELETE_CODE = 0x7f;
const LEADING_DOTS = /^\.+/;
// 文件名留多长：多数文件系统一个名字最多 255 字节，汉字 3 字节一个，留出「 2.md」这样的尾巴
const NAME_MAX_LENGTH = 80;
const MARKDOWN_EXTENSION = '.md';

/** 写一页对话要的字：按导出时的界面语言，加上回复那一方叫什么（CLI 的简称）。 */
export interface MarkdownWords {
  readonly text: Text;
  readonly agentName: string;
}

/** 按语言和这个对话的 CLI 定下要写的字。 */
export function markdownWordsOf(locale: Locale, provider: string): MarkdownWords {
  const text = treeMessages.pick(locale);
  return { text, agentName: text[cliShortNameKeyOf(provider)] };
}

/** 文件头：标题，然后对话 ID、目录（在项目里的才写）、模型。 */
export function markdownHeaderOf(
  agent: Pick<Agent, 'id' | 'title' | 'model'>,
  folderPath: string | null,
  words: MarkdownWords,
): string {
  const { text } = words;
  const lines = [
    `# ${agent.title ?? text.untitled}`,
    '',
    `- ${text.exportConversationId}：\`${agent.id}\``,
  ];
  if (folderPath !== null) {
    lines.push(`- ${text.exportFolder}：\`${folderPath}\``);
  }
  if (agent.model !== null) {
    lines.push(`- ${text.exportModel}：${words.agentName} ${agent.model}`);
  }
  return `${lines.join('\n')}\n`;
}

// 一条写成几行；谁说的决定要不要先写一个「## 你」「## Claude」的小标题
interface Rendered {
  readonly speaker: Speaker;
  readonly body: string;
}

function quoted(line: string): string {
  return `> ${line}`;
}

type ToolItem = Extract<ChatItem, { readonly kind: `tool.${string}` }>;
type MarkerItem = Extract<
  ChatItem,
  { readonly kind: 'error' | 'notification' | 'compaction' | 'providerSwitch' }
>;

function isToolItem(item: ChatItem): item is ToolItem {
  return item.kind.startsWith('tool.');
}

// 用了工具只写一行工具的名字：参数、输出太长，导出里看不过来
function renderedOf(item: ChatItem, words: MarkdownWords): Rendered | null {
  if (isToolItem(item)) {
    const body = quoted(formatMessage(words.text.exportTool, { name: item.data.name }));
    return { speaker: 'agent', body };
  }
  if (item.kind === 'message.user') {
    return { speaker: 'you', body: userBodyOf(item, words.text) };
  }
  if (item.kind === 'message.assistant') {
    return { speaker: 'agent', body: item.data.text };
  }
  if (item.kind === 'reasoning') {
    return null;
  }
  if (item.kind === 'todo') {
    return { speaker: 'agent', body: todoBodyOf(item) };
  }
  return { speaker: 'agent', body: quoted(markerLineOf(item, words.text)) };
}

// 出错、通知、压缩、换提供方：各写一行引用
function markerLineOf(item: MarkerItem, text: Text): string {
  if (item.kind === 'error') {
    return formatMessage(text.exportError, { message: item.data.message });
  }
  if (item.kind === 'notification') {
    return item.data.message;
  }
  if (item.kind === 'compaction') {
    return text.exportCompaction;
  }
  return formatMessage(text.exportProviderSwitch, { provider: item.data.toProvider });
}

function userBodyOf(item: Extract<ChatItem, { kind: 'message.user' }>, text: Text): string {
  const count = item.data.images?.length ?? 0;
  if (count === 0) {
    return item.data.text;
  }
  return `${item.data.text}\n\n${formatMessage(text.exportImages, { count })}`;
}

function todoBodyOf(item: Extract<ChatItem, { kind: 'todo' }>): string {
  return item.data.items.map((each) => `- [${each.completed ? 'x' : ' '}] ${each.text}`).join('\n');
}

/**
 * 一页条目写成 Markdown。历史按整回合分页（不把一个回合切成两半），所以每页从头起算谁在说：
 * 换人时写一个小标题，同一个人接着说的不重复写。
 */
export function markdownOfPage(items: readonly ChatItem[], words: MarkdownWords): string {
  const blocks: string[] = [];
  let lastSpeaker: Speaker | null = null;
  for (const item of items) {
    const rendered = renderedOf(item, words);
    if (rendered === null) {
      continue;
    }
    if (rendered.speaker !== lastSpeaker) {
      const heading = rendered.speaker === 'you' ? words.text.exportYou : words.agentName;
      blocks.push(`## ${heading}`);
      lastSpeaker = rendered.speaker;
    }
    blocks.push(rendered.body);
  }
  return blocks.length === 0 ? '' : `\n${blocks.join('\n\n')}\n`;
}

/** 导出的文件叫什么：对话标题去掉文件名里不能有的字，太长截短；没标题、去完是空的用「新对话」。 */
export function markdownFileNameOf(title: string | null, untitled: string): string {
  // 按 UTF-16 单元拆：控制字符都是一个单元，代理对的两半不会被当成控制字符，拼回去原样
  const printable = (title ?? '').split('').map((char) => (isControlCharacter(char) ? ' ' : char));
  const cleaned = printable
    .join('')
    .replaceAll(UNSAFE_NAME_CHARACTERS, ' ')
    .replaceAll(SPACES, ' ')
    .trim()
    .replace(LEADING_DOTS, '')
    .slice(0, NAME_MAX_LENGTH)
    .trim();
  return `${cleaned === '' ? untitled : cleaned}${MARKDOWN_EXTENSION}`;
}

function isControlCharacter(char: string): boolean {
  const code = char.codePointAt(0) ?? FIRST_PRINTABLE_CODE;
  return code < FIRST_PRINTABLE_CODE || code === DELETE_CODE;
}
