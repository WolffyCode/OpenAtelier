import { shortPathOf, type PathBases } from '@openatelier/sdk';

/** 命令里的一段：原样的字（`fullPath` 为 `null`），或者缩短了的路径（`fullPath` 是原来的完整路径）。 */
export interface CommandPart {
  readonly text: string;
  readonly fullPath: string | null;
}

// 命令里的绝对路径：在行首、空白、引号、等号、冒号、左括号后面，以 / 开头，到空白、引号或 shell 的分隔符为止。
// 只认 / 开头的：Windows 的命令行另有写法，认不准就原样
const ABSOLUTE_PATH = /(?<=^|[\s'"=:(])\/[^\s'";|&<>()]*/gu;

/**
 * 把命令里的绝对路径照对话目录、主目录缩短（`shortPathOf` 的规则），切成一段一段：缩短了的那段带着完整路径，
 * 界面拿它做悬停提示。没有能缩的就是原样一段。
 */
export function commandPartsOf(command: string, bases: PathBases): CommandPart[] {
  const parts: CommandPart[] = [];
  let plainStart = 0;
  for (const match of command.matchAll(ABSOLUTE_PATH)) {
    const fullPath = match[0];
    const short = shortPathOf(fullPath, bases);
    if (short === fullPath) {
      continue;
    }
    parts.push({ text: command.slice(plainStart, match.index), fullPath: null });
    parts.push({ text: short, fullPath });
    plainStart = match.index + fullPath.length;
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
