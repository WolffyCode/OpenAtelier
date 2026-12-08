import type { Workspace } from '@openatelier/sdk';

/** 同一个上级目录下的几个目录；路径只在组名上写一遍。 */
export interface PlaceGroup {
  readonly parent: string;
  readonly workspaces: readonly Workspace[];
}

const HOME_MARK = '~';
const SEPARATOR = '/';

/** 主目录写成 `~`；不在主目录下、还不知道主目录在哪时原样。 */
export function shortPath(path: string, homePath: string | null): string {
  if (homePath === null) {
    return path;
  }
  if (path === homePath) {
    return HOME_MARK;
  }
  return path.startsWith(homePath + SEPARATOR) ? HOME_MARK + path.slice(homePath.length) : path;
}

function parentOf(path: string): string {
  const end = path.lastIndexOf(SEPARATOR);
  return end <= 0 ? SEPARATOR : path.slice(0, end);
}

/**
 * 位置弹层里的目录：只要项目目录（不带目录的对话用的私有目录不列），按上一级目录归在一起，组和组里都照原来的先后。
 * 搜索按名字和显示出来的路径找，不分大小写。
 */
export function placeGroupsOf(
  workspaces: readonly Workspace[],
  options: { readonly query: string; readonly homePath: string | null },
): readonly PlaceGroup[] {
  const wanted = options.query.trim().toLowerCase();
  const groups = new Map<string, Workspace[]>();
  for (const workspace of workspaces) {
    const path = shortPath(workspace.path, options.homePath);
    const isMatch = [workspace.name, path].some((text) => text.toLowerCase().includes(wanted));
    if (workspace.kind === 'project' && isMatch) {
      const parent = parentOf(path);
      groups.set(parent, [...(groups.get(parent) ?? []), workspace]);
    }
  }
  return [...groups].map(([parent, members]) => ({ parent, workspaces: members }));
}
