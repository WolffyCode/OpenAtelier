// agent对话树的选择模式（需求 0088）：照内部引擎客户端侧栏的选择（sidebar-selection/internal/selection-state.ts）——
// 点一下加上或去掉，⇧ 点从起点连选到这一个，跟访达一样：一串 ⇧ 点都从这一串开始前的样子重算，范围能缩回来

/** 选择模式里的样子：选上了哪些对话（key），起点，这一串 ⇧ 点开始前选上的（不在一串 ⇧ 点里时为 `null`）。 */
export interface TreeSelection {
  readonly keys: readonly string[];
  readonly anchorKey: string | null;
  readonly rangeBaseKeys: readonly string[] | null;
}

/** 点一下时的情况：按没按 ⇧，列表上看得见的对话从上到下是哪些。 */
export interface SelectionPress {
  readonly isRange: boolean;
  readonly visibleKeys: readonly string[];
}

const NOT_FOUND = -1;

/** 进选择模式：只选上这一个，它是起点。 */
export function startedSelection(key: string): TreeSelection {
  return { keys: [key], anchorKey: key, rangeBaseKeys: null };
}

function toggled(selection: TreeSelection, key: string): TreeSelection {
  const isSelected = selection.keys.includes(key);
  const keys = isSelected
    ? selection.keys.filter((each) => each !== key)
    : [...selection.keys, key];
  return { keys, anchorKey: key, rangeBaseKeys: null };
}

// 起点或这一个看不见了，连选没有意义：只加上这一个，它成了新起点
function ranged(
  selection: TreeSelection,
  key: string,
  visibleKeys: readonly string[],
): TreeSelection {
  const anchorIndex =
    selection.anchorKey === null ? NOT_FOUND : visibleKeys.indexOf(selection.anchorKey);
  const targetIndex = visibleKeys.indexOf(key);
  if (anchorIndex === NOT_FOUND || targetIndex === NOT_FOUND) {
    const keys = selection.keys.includes(key) ? selection.keys : [...selection.keys, key];
    return { keys, anchorKey: key, rangeBaseKeys: null };
  }
  const base = selection.rangeBaseKeys ?? selection.keys;
  const start = Math.min(anchorIndex, targetIndex);
  const end = Math.max(anchorIndex, targetIndex);
  const inRange = visibleKeys.slice(start, end + 1).filter((each) => !base.includes(each));
  return { keys: [...base, ...inRange], anchorKey: selection.anchorKey, rangeBaseKeys: base };
}

/** 选择模式里点了一个对话：不按 ⇧ 是加上或去掉，按着 ⇧ 是连选。 */
export function pressedSelection(
  selection: TreeSelection,
  key: string,
  press: SelectionPress,
): TreeSelection {
  return press.isRange ? ranged(selection, key, press.visibleKeys) : toggled(selection, key);
}

/** 选上的里还在列表上的那些，按列表的先后；别处归档了、不在了的不算。 */
export function selectionKeysIn(selection: TreeSelection, listedKeys: readonly string[]): string[] {
  return listedKeys.filter((key) => selection.keys.includes(key));
}
