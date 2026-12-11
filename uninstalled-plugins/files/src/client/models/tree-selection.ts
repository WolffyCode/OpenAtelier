// 树里的选中：点、⌘ 点、⇧ 点、方向键走，照 VS Code 和访达。选中的、键盘停在的都记路径，行变了也认得出来
/** 选中了哪些行、⇧ 连选从哪一行算起（`anchor`）、键盘停在哪一行（`focus`）。 */
export interface TreeSelection {
  readonly selected: ReadonlySet<string>;
  readonly anchor: string | null;
  readonly focus: string | null;
}

/** 点了哪一行、按着什么：⌘（Windows 上是 Ctrl）加选或去掉，⇧ 连选。 */
export interface RowClick {
  readonly key: string;
  readonly isToggle: boolean;
  readonly isRange: boolean;
}

/** 什么都没选。 */
export const NO_SELECTION: TreeSelection = { selected: new Set(), anchor: null, focus: null };

const NOT_FOUND = -1;

/** 只选这一行。 */
export function selectOnly(key: string): TreeSelection {
  return { selected: new Set([key]), anchor: key, focus: key };
}

function rangeBetween(keys: readonly string[], from: string | null, to: string): Set<string> {
  const toIndex = keys.indexOf(to);
  const fromIndex = from === null ? NOT_FOUND : keys.indexOf(from);
  if (fromIndex === NOT_FOUND) {
    return new Set([to]);
  }
  const start = Math.min(fromIndex, toIndex);
  const end = Math.max(fromIndex, toIndex);
  return new Set(keys.slice(start, end + 1));
}

/** 点了一行。`keys` 是看得见的行，按顺序。 */
export function clickSelection(
  selection: TreeSelection,
  click: RowClick,
  keys: readonly string[],
): TreeSelection {
  const { key } = click;
  if (click.isRange) {
    const selected = rangeBetween(keys, selection.anchor, key);
    return { selected, anchor: selection.anchor, focus: key };
  }
  if (!click.isToggle) {
    return selectOnly(key);
  }
  const selected = new Set(selection.selected);
  if (selected.has(key)) {
    selected.delete(key);
  } else {
    selected.add(key);
  }
  return { selected, anchor: key, focus: key };
}

/** 键盘走到第 `index` 行；`isExtend`（按着 ⇧）时从 `anchor` 连选到这一行，否则只选它。 */
export function moveSelection(
  selection: TreeSelection,
  keys: readonly string[],
  move: { readonly index: number; readonly isExtend: boolean },
): TreeSelection {
  const key = keys[Math.max(0, Math.min(keys.length - 1, move.index))];
  if (key === undefined) {
    return selection;
  }
  if (!move.isExtend) {
    return selectOnly(key);
  }
  const anchor = selection.anchor ?? key;
  return { selected: rangeBetween(keys, anchor, key), anchor, focus: key };
}

/**
 * 行变了以后（收起、盘上删了）：看不见的不再算选中；键盘停的那一行看不见了，就停到 `fallback`（比如收起的那个文件夹）。
 */
export function keepVisible(
  selection: TreeSelection,
  visible: ReadonlySet<string>,
  fallback: string | null,
): TreeSelection {
  const selected = new Set([...selection.selected].filter((key) => visible.has(key)));
  const isFocusVisible = selection.focus !== null && visible.has(selection.focus);
  const focus = isFocusVisible ? selection.focus : fallback;
  const isAnchorVisible = selection.anchor !== null && visible.has(selection.anchor);
  const anchor = isAnchorVisible ? selection.anchor : focus;
  const isUnchanged =
    selected.size === selection.selected.size &&
    focus === selection.focus &&
    anchor === selection.anchor;
  return isUnchanged ? selection : { selected, anchor, focus };
}
