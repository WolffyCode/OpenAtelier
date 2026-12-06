// 选择器的右键菜单里有哪些项（需求 0047，清单维护者 2026-12-06 确认）：点在一项上一份，点在空白处一份。
// 这里只定有哪些项、点不点得了、打不打勾、右边写哪条快捷键；文案和做什么在视图里
import type { FsSort } from '@openatelier/sdk';
import type { PICKER_SHORTCUT_KEYS, PickerView } from './key-table.ts';

/** 能新建的东西：文件夹，和常用的几种文件（`extension` 不带点）。 */
export const NEW_ITEM_KINDS = [
  { id: 'folder' },
  { id: 'txt', extension: 'txt' },
  { id: 'md', extension: 'md' },
  { id: 'js', extension: 'js' },
  { id: 'ts', extension: 'ts' },
  { id: 'json', extension: 'json' },
  { id: 'py', extension: 'py' },
  { id: 'html', extension: 'html' },
  { id: 'css', extension: 'css' },
  { id: 'sh', extension: 'sh' },
] as const satisfies readonly { readonly id: string; readonly extension?: string }[];

/** 能新建的一种东西的名字。 */
export type NewItemKind = (typeof NEW_ITEM_KINDS)[number]['id'];

type PlainAction =
  | 'open'
  | 'rename'
  | 'duplicate'
  | 'cut'
  | 'copy'
  | 'paste'
  | 'copyPath'
  | 'reveal'
  | 'trash'
  | 'remove'
  | 'toggleHidden'
  | 'copyDirectoryPath'
  | 'revealDirectory';

/** 菜单里的一项要做什么。 */
export type PickerMenuAction =
  | { readonly kind: PlainAction }
  | { readonly kind: 'new'; readonly item: NewItemKind }
  | { readonly kind: 'setView'; readonly view: PickerView }
  | { readonly kind: 'sortBy'; readonly by: FsSort['by'] }
  | { readonly kind: 'sortDirection'; readonly dir: FsSort['dir'] };

type ShortcutId = keyof typeof PICKER_SHORTCUT_KEYS;

/** 菜单里的一行：分隔线、一项，或者带子菜单的一组（新建、查看方式、排序方式）。 */
export type PickerMenuEntry =
  | { readonly kind: 'separator' }
  | {
      readonly kind: 'item';
      readonly action: PickerMenuAction;
      readonly shortcutId?: ShortcutId;
      readonly isDisabled?: boolean;
      readonly isChecked?: boolean;
      readonly isDanger?: boolean;
    }
  | {
      readonly kind: 'group';
      readonly group: 'new' | 'view' | 'sort';
      readonly entries: readonly PickerMenuEntry[];
    };

/** 点在一项上时要看的：一共选了几项、剪贴板里有没有能贴的、后台是不是就在这台电脑上。 */
export interface ItemMenuInput {
  readonly selectedCount: number;
  readonly canPaste: boolean;
  readonly isLocalHost: boolean;
}

/** 点在空白处时要看的：除了能不能贴、后台在不在本机，还有现在的看法、排序、显没显示隐藏文件。 */
export interface BlankMenuInput {
  readonly canPaste: boolean;
  readonly isLocalHost: boolean;
  readonly view: PickerView;
  readonly order: FsSort;
  readonly shouldShowHidden: boolean;
}

const SEPARATOR: PickerMenuEntry = { kind: 'separator' };
const VIEWS: readonly { readonly view: PickerView; readonly shortcutId: ShortcutId }[] = [
  { view: 'icons', shortcutId: 'viewIcons' },
  { view: 'list', shortcutId: 'viewList' },
  { view: 'columns', shortcutId: 'viewColumns' },
];
const SORT_COLUMNS: readonly FsSort['by'][] = ['name', 'mtime', 'size', 'kind'];
const SORT_DIRECTIONS: readonly FsSort['dir'][] = ['asc', 'desc'];

const NEW_GROUP: PickerMenuEntry = {
  kind: 'group',
  group: 'new',
  entries: NEW_ITEM_KINDS.map((item): PickerMenuEntry => {
    const action: PickerMenuAction = { kind: 'new', item: item.id };
    return item.id === 'folder'
      ? { kind: 'item', action, shortcutId: 'newFolder' }
      : { kind: 'item', action };
  }),
};

function pasteEntry(canPaste: boolean): PickerMenuEntry {
  return { kind: 'item', action: { kind: 'paste' }, shortcutId: 'paste', isDisabled: !canPaste };
}

/** 点在一项上的菜单。选了几项时只对一项有意义的那几条点不了；后台不在本机时没有「在访达中显示」。 */
export function itemMenu(input: ItemMenuInput): readonly PickerMenuEntry[] {
  const isSeveral = input.selectedCount > 1;
  const reveal: readonly PickerMenuEntry[] = input.isLocalHost
    ? [{ kind: 'item', action: { kind: 'reveal' }, isDisabled: isSeveral }, SEPARATOR]
    : [];
  return [
    { kind: 'item', action: { kind: 'open' }, shortcutId: 'open', isDisabled: isSeveral },
    SEPARATOR,
    NEW_GROUP,
    SEPARATOR,
    { kind: 'item', action: { kind: 'rename' }, isDisabled: isSeveral },
    { kind: 'item', action: { kind: 'duplicate' }, shortcutId: 'duplicate' },
    SEPARATOR,
    { kind: 'item', action: { kind: 'cut' }, shortcutId: 'cut' },
    { kind: 'item', action: { kind: 'copy' }, shortcutId: 'copy' },
    pasteEntry(input.canPaste),
    {
      kind: 'item',
      action: { kind: 'copyPath' },
      shortcutId: 'copyPath',
      isDisabled: isSeveral,
    },
    SEPARATOR,
    ...reveal,
    { kind: 'item', action: { kind: 'trash' }, shortcutId: 'trash' },
    { kind: 'item', action: { kind: 'remove' }, shortcutId: 'remove', isDanger: true },
  ];
}

function viewGroup(current: PickerView): PickerMenuEntry {
  return {
    kind: 'group',
    group: 'view',
    entries: VIEWS.map(({ view, shortcutId }) => ({
      kind: 'item',
      action: { kind: 'setView', view },
      shortcutId,
      isChecked: view === current,
    })),
  };
}

function sortGroup(order: FsSort): PickerMenuEntry {
  return {
    kind: 'group',
    group: 'sort',
    entries: [
      ...SORT_COLUMNS.map((by): PickerMenuEntry => ({
        kind: 'item',
        action: { kind: 'sortBy', by },
        isChecked: by === order.by,
      })),
      SEPARATOR,
      ...SORT_DIRECTIONS.map((dir): PickerMenuEntry => ({
        kind: 'item',
        action: { kind: 'sortDirection', dir },
        isChecked: dir === order.dir,
      })),
    ],
  };
}

/** 点在空白处的菜单：对当前目录做的事，和怎么看这个目录。 */
export function blankMenu(input: BlankMenuInput): readonly PickerMenuEntry[] {
  const reveal: readonly PickerMenuEntry[] = input.isLocalHost
    ? [{ kind: 'item', action: { kind: 'revealDirectory' } }]
    : [];
  return [
    NEW_GROUP,
    pasteEntry(input.canPaste),
    SEPARATOR,
    viewGroup(input.view),
    sortGroup(input.order),
    {
      kind: 'item',
      action: { kind: 'toggleHidden' },
      shortcutId: 'toggleHidden',
      isChecked: input.shouldShowHidden,
    },
    SEPARATOR,
    { kind: 'item', action: { kind: 'copyDirectoryPath' } },
    ...reveal,
  ];
}
