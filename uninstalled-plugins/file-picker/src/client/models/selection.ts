/**
 * 选中了哪些项（按路径），以及锚点和焦点：锚点是 ⇧ 连选的起点，焦点是方向键从哪儿走。
 * 只选一个时三者是同一项。
 */
export interface Selection {
  readonly selected: ReadonlySet<string>;
  readonly anchor?: string;
  readonly focus?: string;
}

/** 在哪些项里选：看得见的先后顺序、能不能多选、哪些能交出去（⇧ 连选只选得上这些）。 */
export interface SelectionScope {
  readonly order: readonly string[];
  readonly isMultiple: boolean;
  readonly canPick: (id: string) => boolean;
}

/** 一次点击：普通的点、⌘ 点、⇧ 点。 */
export interface ItemClick {
  readonly id: string;
  readonly gesture: 'single' | 'toggle' | 'range';
}

/** 一次方向键：走几项（图标里上下走一行的格数），按没按着 ⇧。 */
export interface FocusMove {
  readonly delta: number;
  readonly isExtending: boolean;
}

/** 什么都没选。 */
export const EMPTY_SELECTION: Selection = { selected: new Set() };

/** 只选这一项，它也是锚点和焦点。 */
export function selectOnly(id: string): Selection {
  return { selected: new Set([id]), anchor: id, focus: id };
}

/** 从锚点连到焦点，只留能交出去的；锚点不在这一页时只算焦点这一项。 */
function selectRange(anchor: string, focus: string, scope: SelectionScope): Selection {
  const anchorIndex = scope.order.indexOf(anchor);
  const focusIndex = scope.order.indexOf(focus);
  const start = anchorIndex < 0 ? focusIndex : Math.min(anchorIndex, focusIndex);
  const end = anchorIndex < 0 ? focusIndex : Math.max(anchorIndex, focusIndex);
  const picked = scope.order.slice(start, end + 1).filter((id) => scope.canPick(id));
  return { selected: new Set(picked), anchor, focus };
}

function toggle(selection: Selection, id: string): Selection {
  const selected = new Set(selection.selected);
  if (selected.has(id)) {
    selected.delete(id);
  } else {
    selected.add(id);
  }
  return { selected, anchor: id, focus: id };
}

/** 点了一项以后选中什么。⌘ 点、⇧ 点只在能多选时算数，不然当普通的点。 */
export function clickItem(
  selection: Selection,
  click: ItemClick,
  scope: SelectionScope,
): Selection {
  if (!scope.isMultiple || click.gesture === 'single') {
    return selectOnly(click.id);
  }
  if (click.gesture === 'toggle') {
    return toggle(selection, click.id);
  }
  return selectRange(selection.anchor ?? click.id, click.id, scope);
}

/**
 * 按了方向键以后选中什么：走 `delta` 项，到头停住；还没有焦点时往下是第一项、往上是最后一项。
 * 能多选时按着 ⇧ 是从锚点连选到新位置，往回走会缩回来。
 */
export function moveFocus(selection: Selection, move: FocusMove, scope: SelectionScope): Selection {
  const lastIndex = scope.order.length - 1;
  const focusIndex = selection.focus === undefined ? -1 : scope.order.indexOf(selection.focus);
  const fallbackIndex = move.delta > 0 ? 0 : lastIndex;
  const nextIndex =
    focusIndex < 0 ? fallbackIndex : Math.max(0, Math.min(lastIndex, focusIndex + move.delta));
  const nextFocus = scope.order[nextIndex];
  if (nextFocus === undefined) {
    return selection;
  }
  if (!move.isExtending || !scope.isMultiple) {
    return selectOnly(nextFocus);
  }
  return selectRange(selection.anchor ?? selection.focus ?? nextFocus, nextFocus, scope);
}
