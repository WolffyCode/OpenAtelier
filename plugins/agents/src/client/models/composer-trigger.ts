/** 输入框里正在打的一个 `@` 或 `/`：从记号开始到光标，后面是查的字。 */
export interface ComposerTrigger {
  readonly kind: 'file' | 'command';
  readonly start: number;
  readonly end: number;
  readonly query: string;
  /** `/` 是不是在最开头：在句子中间只能选 skill。 */
  readonly isAtStart: boolean;
}

// 规则照内部引擎的输入框：`@` 前面是字母数字的当邮箱，不算；`/` 前面必须是空白或者开头。查的字里不能有空白和引号
const FILE_QUERY = /^[^\s"'<>]*$/u;
const COMMAND_QUERY = /^[^\s"'/]*$/u;
const EMAIL_BEFORE = /[\w+]$/u;
const BLANK_BEFORE = /(?:^|\s)$/u;

function triggerAt(
  before: string,
  mark: string,
  isAllowed: (textBefore: string, query: string) => boolean,
): { start: number; query: string } | null {
  for (let at = before.lastIndexOf(mark); at >= 0; at = before.lastIndexOf(mark, at - 1)) {
    const query = before.slice(at + 1);
    if (isAllowed(before.slice(0, at), query)) {
      return { start: at, query };
    }
    if (at === 0) {
      return null;
    }
  }
  return null;
}

/** 光标处正在打哪个记号；没有返回 `null`。两个都像时以 `@` 为准：`@src/` 里的斜杠是路径。 */
export function composerTriggerOf(text: string, cursor: number): ComposerTrigger | null {
  const end = Math.max(0, Math.min(cursor, text.length));
  const before = text.slice(0, end);
  const file = triggerAt(
    before,
    '@',
    (textBefore, query) => !EMAIL_BEFORE.test(textBefore) && FILE_QUERY.test(query),
  );
  if (file !== null) {
    return { kind: 'file', ...file, end, isAtStart: file.start === 0 };
  }
  const command = triggerAt(
    before,
    '/',
    (textBefore, query) => BLANK_BEFORE.test(textBefore) && COMMAND_QUERY.test(query),
  );
  return command === null
    ? null
    : { kind: 'command', ...command, end, isAtStart: command.start === 0 };
}

/** 换好以后的文字和光标。 */
export interface ReplacedText {
  readonly text: string;
  readonly cursor: number;
}

function replaced(text: string, trigger: ComposerTrigger, inserted: string): ReplacedText {
  const before = text.slice(0, trigger.start) + inserted;
  return { text: before + text.slice(trigger.end), cursor: before.length };
}

/** 选了一个文件：连 `@` 一起换成带引号的相对路径，路径里有空格 CLI 也认得出是一个。 */
export function withFile(text: string, trigger: ComposerTrigger, path: string): ReplacedText {
  return replaced(text, trigger, `"${path.replaceAll('"', String.raw`\"`)}"`);
}

/** 选了一条命令：补全名字；后面没字了就带一个空格，接着写参数。 */
export function withCommand(text: string, trigger: ComposerTrigger, name: string): ReplacedText {
  const isLast = trigger.end === text.length;
  return replaced(text, trigger, isLast ? `/${name} ` : `/${name}`);
}
