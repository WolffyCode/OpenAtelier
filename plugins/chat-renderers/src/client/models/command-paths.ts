import { shortPathOf, type PathBases } from '@openatelier/sdk';

/** 命令里的一段：原样的字（`fullPath` 为 `null`），或者缩短了的路径（`fullPath` 是原来的完整路径）。 */
export interface CommandPart {
  readonly text: string;
  readonly fullPath: string | null;
}

// 命令里的绝对路径：在行首、空白、引号、反引号、等号、左括号后面，以 / 开头，到空白、引号或 shell 的分隔符为止。
// 只认 / 开头的：Windows 的命令行另有写法，认不准就原样
const ABSOLUTE_PATH = /(?<=^|[\s'"`=(])\/[^\s'"`;|&<>()]*/gu;
// 带这些的写不准，原样：转义（\）、通配和展开（* ? [ { $）、冒号（别的机器上的 host:/path、PATH 那样的列表）
const UNSURE_CHARACTER = /[\\*?[{$:]/u;
// 有 .. 这一段的原样：缩了以后像在目录里，其实可能跑到了外面
const PARENT_SEGMENT = /(?:^|\/)\.\.(?:\/|$)/u;
const QUOTES: ReadonlySet<string> = new Set(["'", '"']);
// 没被引号包着的路径后面只能是这些（或者命令完了）：不然是没截全
const UNQUOTED_END = /[\s`;|&<>()]/u;

// 匹配到的这一段是不是一整个路径：引号里的要正好收在同一种引号上，不在引号里的要收在空白或分隔符上
function isWholePath(command: string, start: number, end: number): boolean {
  const before = command.charAt(start - 1);
  const after = command.charAt(end);
  if (QUOTES.has(before)) {
    return after === before;
  }
  return after === '' || UNQUOTED_END.test(after);
}

/**
 * 卡上、命令里一个路径的写法：照 `shortPathOf` 缩短，有 `..` 这一段的原样——缩了以后开头像在对话目录里，
 * 其实可能跑到了外面（`/…/proj/sub/../../etc/passwd` 不能写成 `sub/../../etc/passwd`）。
 */
export function displayPathOf(path: string, bases: PathBases): string {
  return PARENT_SEGMENT.test(path) ? path : shortPathOf(path, bases);
}

// 这一段能不能缩：一整个、没有写不准的字符；能缩的回缩短的样子，不能的回 null
function shortenedAt(command: string, match: RegExpExecArray, bases: PathBases): string | null {
  const path = match[0];
  const isSure =
    isWholePath(command, match.index, match.index + path.length) && !UNSURE_CHARACTER.test(path);
  const short = isSure ? displayPathOf(path, bases) : path;
  return short === path ? null : short;
}

/**
 * 把命令里的绝对路径照对话目录、主目录缩短（`shortPathOf` 的规则），切成一段一段：缩短了的那段带着完整路径，
 * 界面拿它做悬停提示。认不准的（带空格没截全的、转义的、通配的、远程的、有 .. 的）原样；没有能缩的就是原样一段。
 */
export function commandPartsOf(command: string, bases: PathBases): CommandPart[] {
  const parts: CommandPart[] = [];
  let plainStart = 0;
  for (const match of command.matchAll(ABSOLUTE_PATH)) {
    const short = shortenedAt(command, match, bases);
    if (short === null) {
      continue;
    }
    parts.push({ text: command.slice(plainStart, match.index), fullPath: null });
    parts.push({ text: short, fullPath: match[0] });
    plainStart = match.index + match[0].length;
  }
  parts.push({ text: command.slice(plainStart), fullPath: null });
  return parts.filter((part) => part.text !== '');
}

/** 命令缩短以后的样子，见 {@link commandPartsOf}。 */
export function shortCommandOf(command: string, bases: PathBases): string {
  return commandPartsOf(command, bases)
    .map((part) => part.text)
    .join('');
}

const SEPARATORS = /[/\\]+/u;

/** 目录的名字（最后一段）：卡头上「在 proj 里」用；根目录、空的照原样。 */
export function folderNameOf(path: string): string {
  const name = path.split(SEPARATORS).findLast((segment) => segment !== '');
  return name ?? path;
}
