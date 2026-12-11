// 在树里就地起名字（需求 0079）：新建文件、文件夹时在上级下面多一行名字框，改名时那一行的名字变成名字框。
// 名字的规则照 sdk 的 checkEntryName（文件选择器也用它）；新建时名字里可以写 a/b/c.ts，中间的文件夹一起建（照 VS Code）
import { checkEntryName } from '@openatelier/sdk';
import {
  DRAFT_KEY,
  isFolderEntry,
  type DraftRow,
  type Listing,
  type TreeRow,
} from './tree-rows.ts';

/** 名字为什么不能用：空的、带不能用的字、已经有了、后台没做成。 */
export type NameProblem = 'empty' | 'invalid-character' | 'taken' | 'failed';

/** 正在新建：建在哪个文件夹里（根文件夹是它的路径）、建文件还是文件夹、名字框里的字。 */
export interface CreateEditing {
  readonly kind: 'create';
  readonly parentPath: string;
  readonly isFolder: boolean;
  readonly name: string;
  readonly problem: NameProblem | null;
}

/** 正在改名：哪一项、它原来的名字、它在哪个文件夹里、名字框里的字。 */
export interface RenameEditing {
  readonly kind: 'rename';
  readonly path: string;
  readonly originalName: string;
  readonly parentPath: string;
  readonly isFolder: boolean;
  readonly name: string;
  readonly problem: NameProblem | null;
}

/** 正在起名字的那一行；没在起时为 `null`。 */
export type TreeEditing = CreateEditing | RenameEditing;

const PATH_MARK = '/';
const NOT_FOUND = -1;

/** 新建时名字框插在上级文件夹的第一项前面；上级是根文件夹时在最上面。 */
export function withDraftRow(
  rows: readonly TreeRow[],
  editing: CreateEditing,
  rootPath: string,
): TreeRow[] {
  const parentIndex =
    editing.parentPath === rootPath
      ? NOT_FOUND
      : rows.findIndex((row) => row.key === editing.parentPath);
  const isParentShown = editing.parentPath === rootPath || parentIndex !== NOT_FOUND;
  if (!isParentShown) {
    return [...rows];
  }
  const parentDepth = rows[parentIndex]?.depth ?? NOT_FOUND;
  const draft: DraftRow = {
    kind: 'draft',
    key: DRAFT_KEY,
    depth: parentDepth + 1,
    parentIndex,
    isFolder: editing.isFolder,
  };
  // 插进去以后，后面每一行记着的上级位置往后挪一格
  const shifted = rows.map((row, index) => {
    const isAfter = index > parentIndex;
    return isAfter && row.parentIndex > parentIndex
      ? { ...row, parentIndex: row.parentIndex + 1 }
      : row;
  });
  return [...shifted.slice(0, parentIndex + 1), draft, ...shifted.slice(parentIndex + 1)];
}

/** 新建时名字拆成的几段：a/b/c.ts 是 a、b 两个文件夹和 c.ts；每段去掉首尾空白，空的段不要。 */
export function createPartsOf(name: string): string[] {
  return name
    .split(PATH_MARK)
    .map((part) => part.trim())
    .filter((part) => part !== '');
}

/**
 * 名字框里的字现在能不能用。新建时每一段都不能带不能用的字，第一段不能跟上级里已有的重名（第一段是已有的文件夹、后面还有段时
 * 不算重名，就建在它里面）；改名时不许带 /，不能跟同一个文件夹里别的项重名，没改就是能用。
 */
export function nameProblemOf(
  editing: TreeEditing,
  siblings: readonly { readonly name: string; readonly isFolder: boolean }[],
): NameProblem | null {
  if (editing.kind === 'rename') {
    const others = siblings.filter((sibling) => sibling.name !== editing.originalName);
    const check = checkEntryName(
      editing.name,
      others.map((sibling) => sibling.name),
    );
    return check.kind === 'ok' ? null : check.kind;
  }
  const parts = createPartsOf(editing.name);
  const [first, ...rest] = parts;
  if (first === undefined) {
    return 'empty';
  }
  const existingFolder = siblings.find((sibling) => sibling.name === first && sibling.isFolder);
  const isIntoExistingFolder = existingFolder !== undefined && rest.length > 0;
  const firstCheck = checkEntryName(
    first,
    isIntoExistingFolder ? [] : siblings.map((sibling) => sibling.name),
  );
  const restCheck = rest
    .map((part) => checkEntryName(part, []))
    .find((check) => check.kind !== 'ok');
  if (firstCheck.kind !== 'ok') {
    return firstCheck.kind;
  }
  return restCheck === undefined ? null : restCheck.kind;
}

/** 一个文件夹里已有的项（名字和是不是文件夹），名字框查重名用；还没读到时是空的。 */
export function siblingsIn(
  listing: Listing | undefined,
): { readonly name: string; readonly isFolder: boolean }[] {
  return (listing?.entries ?? []).map((entry) => ({
    name: entry.name,
    isFolder: isFolderEntry(entry),
  }));
}
