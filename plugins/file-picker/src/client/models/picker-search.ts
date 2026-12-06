// 搜索框两用（界面设计第 3 节）：打字时问后台「这台电脑上其他位置」的模糊匹配；以 / ~ C:\ 开头时是前往路径，
// 看它在不在、上一级里能补全的目录。用户打的路径照 0028 按这台电脑的分隔符拆一次，后台给的路径不拆
import {
  FS_PAGE_MAX,
  type CancelSignal,
  type fsContract,
  type FsSuggestion,
  type HostId,
  type Place,
  type ServiceProxy,
} from '@openatelier/sdk';
import { foldName } from './name-match.ts';
import {
  expandHome,
  splitPathInput,
  withoutTrailingSeparator,
  type PathStyle,
} from './path-input.ts';

/** 后台给的「其他位置」：问的是哪段字、问到哪了、给了哪些。 */
export interface Suggestions {
  readonly input: string;
  readonly status: 'loading' | 'done' | 'failed';
  readonly items: readonly FsSuggestion[];
}

/** 前往路径时能补全的一个下一级目录。 */
export interface PathChild {
  readonly name: string;
  readonly path: string;
}

/**
 * 看一个打了一半的路径：要去的目录（`target`）在不在、是目录还是文件（`kind`，还没看完是 `null`），以及上一级里以最后一段
 * 开头的目录（Tab 补全用）。
 */
export interface PathLookup {
  readonly input: string;
  readonly target: string;
  readonly status: 'loading' | 'done';
  readonly kind: 'dir' | 'file' | 'missing' | null;
  readonly children: readonly PathChild[];
}

/** 这台电脑的主目录和路径写法，从后台给的个人目录认：`/` 开头的是 Mac、Linux 的写法。 */
export interface PathContext {
  readonly home: string;
  readonly style: PathStyle;
}

/** 用户打的路径换成的几样：要去的目录，它的上一级，以及最后一段打了什么。 */
interface ResolvedInput {
  readonly target: string;
  readonly parent: string;
  readonly fragment: string;
}

// 照效果稿：「下一级」最多列这么多
const MAX_PATH_CHILDREN = 40;
const POSIX_ROOT = '/';
const ONLY_FOLDERS = ['dir'] as const;

/** 主目录和路径写法；后台给的常用位置还没到、或者没给个人目录时是 `null`。 */
export function pathContextOf(
  places: { readonly favorites: readonly Place[] } | null,
): PathContext | null {
  const home = places?.favorites.find((place) => place.kind === 'home')?.path;
  if (home === undefined) {
    return null;
  }
  return { home, style: home.startsWith(POSIX_ROOT) ? 'posix' : 'windows' };
}

/** 用户打的路径：`~` 换成主目录，拆出上一级和最后一段；不知道主目录时照原样、按 Mac 的写法拆。 */
export function resolvePathInput(input: string, context: PathContext | null): ResolvedInput {
  const style = context?.style ?? 'posix';
  const expanded = context === null ? input : expandHome(input, context.home, style);
  const { parent, fragment } = splitPathInput(expanded, style);
  return {
    target: withoutTrailingSeparator(expanded, style),
    parent: withoutTrailingSeparator(parent, style),
    fragment,
  };
}

/** 查路径要用的：文件服务、哪台电脑、这一次的取消信号。 */
export interface LookupCall {
  readonly fs: ServiceProxy<typeof fsContract>;
  readonly hostId: HostId;
  readonly signal: CancelSignal;
}

/** 一个路径指的是什么：目录（含指向目录的链接）、文件（含应用包），读不到的都算不在。 */
async function kindOf(path: string, call: LookupCall): Promise<'dir' | 'file' | 'missing'> {
  try {
    const stat = await call.fs.call('stat', { hostId: call.hostId, path }, { signal: call.signal });
    const isDirectory = stat.kind === 'dir' || stat.target?.kind === 'dir';
    return isDirectory ? 'dir' : 'file';
  } catch {
    // 不存在、没权限、被取消都当成「去不了」：前往时提示找不到，补全时不列
    return 'missing';
  }
}

/** 上一级里以最后一段开头的目录，按名字排，最多 40 个；上一级读不了时没有。 */
async function childrenOf(resolved: ResolvedInput, call: LookupCall): Promise<PathChild[]> {
  try {
    const page = await call.fs.call(
      'list',
      {
        hostId: call.hostId,
        path: resolved.parent,
        limit: FS_PAGE_MAX,
        filter: { kinds: [...ONLY_FOLDERS] },
      },
      { signal: call.signal },
    );
    const prefix = foldName(resolved.fragment);
    return page.entries
      .filter((entry) => foldName(entry.name).startsWith(prefix))
      .slice(0, MAX_PATH_CHILDREN)
      .map((entry) => ({ name: entry.name, path: entry.path }));
  } catch {
    // 上一级不在、读不了、被取消时没有可补全的，「前往」那一行照样写
    return [];
  }
}

/** 看一个打了一半的路径：它在不在、上一级里能补全的目录。不会失败，读不到的算不在、没有下一级。 */
export async function lookUpPath(
  input: string,
  context: { readonly call: LookupCall; readonly paths: PathContext | null },
): Promise<PathLookup> {
  const resolved = resolvePathInput(input, context.paths);
  const [kind, children] = await Promise.all([
    kindOf(resolved.target, context.call),
    childrenOf(resolved, context.call),
  ]);
  return { input, target: resolved.target, status: 'done', kind, children };
}

/** 前往一个路径要进哪个目录、选中什么：目录就进它；文件就进它所在的目录、选中它；不在时是 `null`。 */
export async function destinationOf(
  input: string,
  context: { readonly call: LookupCall; readonly paths: PathContext | null },
): Promise<{ readonly directory: string; readonly select?: string } | null> {
  const resolved = resolvePathInput(input, context.paths);
  const kind = await kindOf(resolved.target, context.call);
  if (kind === 'missing') {
    return null;
  }
  return kind === 'dir'
    ? { directory: resolved.target }
    : { directory: resolved.parent, select: resolved.target };
}
