// 用户在搜索框里打的路径。后台给的路径界面从不拆（上一级、面包屑都用后台算好的）；只有用户打的，
// 补全时要知道最后一段打了什么，按这台电脑的分隔符拆一次
import { foldName } from './name-match.ts';

/** 这台电脑的路径写法：Mac 和 Linux 用 `/`，Windows 用 `\`（也认 `/`）。 */
export type PathStyle = 'posix' | 'windows';

/** 用户打的路径拆成两段：最后一个分隔符之前（带着它），和最后一段。 */
export interface PathInputParts {
  readonly parent: string;
  readonly fragment: string;
}

const HOME_MARK = '~';
const SEPARATORS: Readonly<Record<PathStyle, readonly string[]>> = {
  posix: ['/'],
  windows: ['\\', '/'],
};
const PRIMARY_SEPARATOR: Readonly<Record<PathStyle, string>> = { posix: '/', windows: '\\' };
// 以 / ~ 或盘符加分隔符开头的是前往路径，别的是搜索
const PATH_INPUT_PATTERN = /^(\/|~|[A-Za-z]:[\\/])/;
// 根目录：Mac 和 Linux 的 /，Windows 的盘符根
const ROOT_PATTERN = /^(\/|[A-Za-z]:[\\/])$/;

/** 搜索框里打的是不是一个路径（前往路径），不是就是搜索。 */
export function isPathInput(input: string): boolean {
  return PATH_INPUT_PATTERN.test(input);
}

function endsWithSeparator(text: string, style: PathStyle): boolean {
  return SEPARATORS[style].some((separator) => text.endsWith(separator));
}

/** 在最后一个分隔符后面拆开；单独一个 `~` 是主目录本身。 */
export function splitPathInput(input: string, style: PathStyle): PathInputParts {
  if (input === HOME_MARK) {
    return { parent: HOME_MARK + PRIMARY_SEPARATOR[style], fragment: '' };
  }
  const cut = Math.max(...SEPARATORS[style].map((separator) => input.lastIndexOf(separator)));
  return { parent: input.slice(0, cut + 1), fragment: input.slice(cut + 1) };
}

/** 几个名字共同的开头（不分大小写比），用第一个名字的写法。 */
function commonPrefix(names: readonly [string, ...string[]]): string {
  const [first] = names;
  for (let length = first.length; length > 0; length -= 1) {
    const prefix = foldName(first.slice(0, length));
    if (names.every((name) => foldName(name).startsWith(prefix))) {
      return first.slice(0, length);
    }
  }
  return '';
}

/**
 * 按 Tab 以后搜索框里是什么。`childNames` 是最后一段所在目录里的下一级目录名：能补的只有一个时补成
 * 它的名字加分隔符；有几个时补到它们共同的开头；一个都没有时不变。
 */
export function completePathInput(
  input: string,
  childNames: readonly string[],
  style: PathStyle,
): string {
  const { parent, fragment } = splitPathInput(input, style);
  const prefix = foldName(fragment);
  const [first, ...rest] = childNames.filter((name) => foldName(name).startsWith(prefix));
  if (first === undefined) {
    return input;
  }
  if (rest.length === 0) {
    return parent + first + PRIMARY_SEPARATOR[style];
  }
  return parent + commonPrefix([first, ...rest]);
}

/** `~` 开头的换成主目录，别的不变。 */
export function expandHome(input: string, home: string, style: PathStyle): string {
  if (input === HOME_MARK) {
    return home;
  }
  const isUnderHome = SEPARATORS[style].some((separator) =>
    input.startsWith(HOME_MARK + separator),
  );
  if (!isUnderHome) {
    return input;
  }
  const rest = input.slice(HOME_MARK.length + 1);
  const joint = endsWithSeparator(home, style) ? '' : PRIMARY_SEPARATOR[style];
  return home + joint + rest;
}

/** 给人看的写法：Mac 和 Linux 上主目录下的写成 `~/…`；Windows 照原样。 */
export function displayPath(path: string, home: string, style: PathStyle): string {
  if (style === 'windows') {
    return path;
  }
  if (path === home) {
    return HOME_MARK;
  }
  const homePrefix = home + PRIMARY_SEPARATOR.posix;
  return path.startsWith(homePrefix) ? HOME_MARK + path.slice(home.length) : path;
}

/** 按 ⌘⇧G 时填进搜索框的字：当前目录的显示写法加一个分隔符，根目录本来就带着，不重复加。 */
export function goToFolderText(currentPath: string, home: string, style: PathStyle): string {
  const shown = displayPath(currentPath, home, style);
  return endsWithSeparator(shown, style) ? shown : shown + PRIMARY_SEPARATOR[style];
}

/** 用户打的目录写法去掉末尾的分隔符（`~/Developer/` → `~/Developer`），根目录本身（`/`、`C:\\`）留着。 */
export function withoutTrailingSeparator(path: string, style: PathStyle): string {
  if (ROOT_PATTERN.test(path) || !endsWithSeparator(path, style)) {
    return path;
  }
  return path.slice(0, -1);
}
