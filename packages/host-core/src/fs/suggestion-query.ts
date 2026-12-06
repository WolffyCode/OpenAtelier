import type { PlatformPath } from 'node:path';

// 照内部引擎的目录建议（directory-suggestions.ts 的 parseQuery、normalizeQueryInput），参数取它在
// 「添加项目」里用的那一套：路径按主目录算、`~` 是主目录、以 `~` `/` `./` 开头的才算路径、空查询什么都不给。

/** 一次查询怎么找：带不带路径、在哪个上级目录下、找什么名字。 */
export interface QueryPlan {
  readonly isPathQuery: boolean;
  /** 查询里最后一个 `/` 之前的部分（相对搜索的根）。 */
  readonly parentPart: string;
  /** 最后一个 `/` 之后的部分。 */
  readonly searchTerm: string;
  /** 规范化后的整个查询，相对搜索的根，用 `/` 分隔。 */
  readonly normalizedQuery: string;
  /** 搜索的根是文件系统的根、查询又只有一段时：直接列这个目录里的项。 */
  readonly isBrowsingExactPath: boolean;
}

/** 解析查询要知道的：搜索的根（解析过链接的）、没解析过的原样，和这台 host 的路径规则。 */
export interface QueryRoots {
  readonly root: string;
  readonly configuredRoot: string;
  readonly path: PlatformPath;
}

const HOME_ALIAS = '~';
const SEPARATOR = '/';
const BACKSLASHES = /\\/gu;
const LEADING_SEPARATORS = /^\/+/u;
const LEADING_DOT_SLASHES = /^\.\/+/u;
const REPEATED_SEPARATORS = /\/{2,}/gu;

/** `candidate` 在 `root` 里面（含它自己）。 */
export function isPathInsideRoot(root: string, candidate: string, path: PlatformPath): boolean {
  const relative = path.relative(root, candidate);
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

/** 相对 `root` 的路径，用 `/` 分隔；就是 `root` 时是 `.`。 */
export function relativeToRoot(root: string, absolutePath: string, path: PlatformPath): string {
  const relative = path.relative(root, absolutePath);
  return relative === '' ? '.' : relative.split(path.sep).join(SEPARATOR);
}

function isFilesystemRoot(target: string, path: PlatformPath): boolean {
  return path.relative(path.parse(target).root, target) === '';
}

/**
 * 在哪找：一般是主目录；输入的是主目录外的绝对路径（`/Volumes` 下的盘、`D:\…`）时，是那条路径所在的文件系统的根。
 * 内部引擎只在主目录下找，选择器能前往任何路径，所以多了后一种（需求 0031）。
 */
export function searchRootOf(typed: string, home: string, path: PlatformPath): string {
  const candidate = typed.trim().replace(BACKSLASHES, SEPARATOR);
  if (!path.isAbsolute(candidate)) {
    return home;
  }
  const absolute = path.resolve(candidate);
  return isPathInsideRoot(home, absolute, path) ? home : path.parse(absolute).root;
}

interface NormalizedInput {
  readonly typed: string;
  readonly normalized: string;
  readonly isRooted: boolean;
  readonly isAbsolute: boolean;
}

function stripHomeAlias(typed: string): { readonly rest: string; readonly isRooted: boolean } {
  const isAliased = typed === HOME_ALIAS || typed.startsWith(`${HOME_ALIAS}${SEPARATOR}`);
  if (!isAliased) {
    return { rest: typed, isRooted: false };
  }
  return { rest: typed.slice(HOME_ALIAS.length).replace(LEADING_SEPARATORS, ''), isRooted: true };
}

// 绝对路径换成相对搜索的根；在根外面（解析过的、原样的都不在）时为 undefined
function relativeAbsoluteQuery(query: string, roots: QueryRoots): string | undefined {
  const { path } = roots;
  const absolute = path.resolve(query);
  const queryRoot = [roots.root, roots.configuredRoot].find((root) =>
    isPathInsideRoot(root, absolute, path),
  );
  if (queryRoot === undefined) {
    return undefined;
  }
  const relative = relativeToRoot(queryRoot, absolute, path);
  // 以分隔符结尾表示「列这个目录里的」
  const isBrowsingDirectory = query.endsWith(SEPARATOR) && relative !== '.';
  return isBrowsingDirectory ? `${relative}${SEPARATOR}` : relative;
}

function normalizeQueryInput(query: string, roots: QueryRoots): NormalizedInput | null {
  const typed = query.trim().replace(BACKSLASHES, SEPARATOR);
  const aliased = stripHomeAlias(typed);
  let normalized = aliased.rest;
  let isRooted = aliased.isRooted;
  const isAbsolute = roots.path.isAbsolute(normalized);
  if (isAbsolute) {
    const relative = relativeAbsoluteQuery(normalized, roots);
    if (relative === undefined) {
      return null;
    }
    isRooted = true;
    normalized = relative;
  }
  if (normalized.startsWith('./')) {
    isRooted = true;
  }
  normalized = normalized.replace(LEADING_DOT_SLASHES, '').replace(REPEATED_SEPARATORS, SEPARATOR);
  const isRootItself = normalized === '.' && (isRooted || typed === '.');
  return { typed, normalized: isRootItself ? '' : normalized, isRooted, isAbsolute };
}

const BROWSE_ROOT: QueryPlan = {
  isPathQuery: true,
  parentPart: '',
  searchTerm: '',
  normalizedQuery: '',
  isBrowsingExactPath: false,
};

// 带路径的查询按最后一个 `/` 拆成上一级和名字；只有名字的查询整个都是名字
function splitAtLastSeparator(normalized: string, isRooted: boolean): QueryPlan {
  const slash = normalized.lastIndexOf(SEPARATOR);
  const hasParent = isRooted && slash >= 0;
  return {
    isPathQuery: isRooted,
    parentPart: hasParent ? normalized.slice(0, slash) : '',
    searchTerm: hasParent ? normalized.slice(slash + 1) : normalized,
    normalizedQuery: normalized,
    isBrowsingExactPath: false,
  };
}

/** 解析一次查询；空查询、在根外面的绝对路径返回 `null`，什么都不建议。 */
export function planQuery(query: string, roots: QueryRoots): QueryPlan | null {
  const input = normalizeQueryInput(query, roots);
  if (input === null) {
    return null;
  }
  const { normalized, isRooted } = input;
  if (normalized === '') {
    const isBrowsingRoot = isRooted || input.typed === '.';
    return isBrowsingRoot ? BROWSE_ROOT : null;
  }
  const isSingleSegmentAtFilesystemRoot =
    input.isAbsolute && isFilesystemRoot(roots.root, roots.path) && !normalized.includes(SEPARATOR);
  if (isSingleSegmentAtFilesystemRoot) {
    return {
      ...BROWSE_ROOT,
      parentPart: normalized,
      normalizedQuery: normalized,
      isBrowsingExactPath: true,
    };
  }
  return splitAtLastSeparator(normalized, isRooted);
}
