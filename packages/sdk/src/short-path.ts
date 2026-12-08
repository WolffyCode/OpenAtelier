// 对话里路径怎么写（需求 0142）：渲染器、agent对话框都照这一份，同一个路径在各处写得一样

/** 缩短路径时对照的两个目录：对话目录、这台 host 的主目录；不知道时为 `null`。渲染器拿到的 `ChatSessionInfo` 可以直接传。 */
export interface PathBases {
  readonly cwd: string | null;
  readonly homePath: string | null;
}

const HOME_MARK = '~';
const CURRENT_DIRECTORY = '.';
// host 可能是 Windows：两种分隔符都认，缩短后保留路径里原来的那种
const TRAILING_SEPARATORS = /[/\\]+$/u;
const SEPARATOR = /[/\\]/u;

/**
 * `path` 在 `directory` 里面时，是目录后面那一段（带开头的分隔符；就是这个目录时为空串）；不在里面是 `null`。
 * 根目录（去掉末尾分隔符后不剩分隔符的，`/`、`C:\`）不算：拿它缩，`/etc/hosts` 会写成看着像相对路径的 `etc/hosts`。
 */
function restUnder(path: string, directory: string): string | null {
  const base = directory.replace(TRAILING_SEPARATORS, '');
  const isRoot = !SEPARATOR.test(base);
  if (isRoot || !path.startsWith(base)) {
    return null;
  }
  const rest = path.slice(base.length);
  // 同名前缀的兄弟目录：/a/proj2 不在 /a/proj 里
  const isInside = rest === '' || SEPARATOR.test(rest.charAt(0));
  return isInside ? rest.replace(TRAILING_SEPARATORS, '') : null;
}

/**
 * 路径在对话里的写法：对话目录里写相对路径（就是对话目录时写 `.`），不在对话目录里、在主目录下写 `~/…`，别处原样。
 * 相对路径、不认识的写法原样返回。完整路径由调用方自己留着，放进悬停提示。
 *
 * 只按字符串认，不碰文件系统：不认大小写、不解析 `..`、不跟符号链接，中间连着几个分隔符、`/` 和 `\` 混着用的不先规整
 * （这几种都是认不出来、原样写）；`\` 在哪台 host 上都当分隔符，Mac 上名字里带 `\` 的（很少见）会被拆开、可能缩错。
 */
export function shortPathOf(path: string, bases: PathBases): string {
  const inCwd = bases.cwd === null ? null : restUnder(path, bases.cwd);
  if (inCwd !== null) {
    return inCwd === '' ? CURRENT_DIRECTORY : inCwd.slice(1);
  }
  const inHome = bases.homePath === null ? null : restUnder(path, bases.homePath);
  return inHome === null ? path : HOME_MARK + inHome;
}
