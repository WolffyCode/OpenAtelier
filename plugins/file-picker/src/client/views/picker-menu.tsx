// 选择器的右键菜单（需求 0047）：把模型定的那些项配上文案和右边的键，交给公共的弹出菜单画；选了一项做什么也在这里
import { formatMessage } from '@openatelier/sdk';
import { PopupMenu, useShortcutLabeler, type PopupMenuEntry } from '@openatelier/ui';
import type { ReactNode } from 'react';
import type { PickerText } from '../../../i18n/messages.ts';
import { canPaste } from '../models/file-operations.ts';
import {
  blankMenu,
  itemMenu,
  type NewItemKind,
  type PickerMenuAction,
  type PickerMenuEntry,
} from '../models/picker-menu.ts';
import type { PickerState } from '../models/picker-session.ts';
import { formatCount } from './entry-text.ts';
import type { FileActions } from './file-actions.ts';
import { useTextContext, type PickerHandle, type PickerViewProps } from './picker-hooks.ts';

/** 开着的菜单：摆在屏幕上哪儿，对哪几项（`null` 是点在空白处，对当前目录）。 */
export interface OpenMenu {
  readonly anchor: { readonly x: number; readonly y: number };
  readonly paths: readonly string[] | null;
}

/** 菜单里的项做事要用到的：对文件动手的那组动作、怎么开始起名字、怎么打开一项。 */
export interface MenuDeps {
  readonly model: PickerHandle;
  readonly files: FileActions;
  readonly startNew: (item: NewItemKind) => void;
  readonly startRename: (path: string) => void;
  readonly open: (path: string) => void;
}

type ActionKind = PickerMenuAction['kind'];
type TextKey = keyof PickerText;

const GROUP_LABELS = { new: 'menuNew', view: 'menuView', sort: 'sort' } as const;
const NEW_LABELS = {
  folder: 'newFolderKind',
  txt: 'newTxt',
  md: 'newMd',
  js: 'newJs',
  ts: 'newTs',
  json: 'newJson',
  py: 'newPy',
  html: 'newHtml',
  css: 'newCss',
  sh: 'newSh',
} as const satisfies Record<NewItemKind, TextKey>;
const VIEW_LABELS = { icons: 'viewIcons', list: 'viewList', columns: 'viewColumns' } as const;
const SORT_LABELS = {
  name: 'columnName',
  mtime: 'columnModified',
  size: 'columnSize',
  kind: 'columnKind',
} as const;
const DIRECTION_LABELS = { asc: 'ascending', desc: 'descending' } as const;
const PLAIN_LABELS = {
  open: 'menuOpen',
  rename: 'menuRename',
  duplicate: 'menuDuplicate',
  cut: 'menuCut',
  copy: 'menuCopy',
  paste: 'menuPaste',
  copyPath: 'menuCopyPath',
  reveal: 'menuReveal',
  trash: 'menuTrash',
  remove: 'menuRemove',
  toggleHidden: 'showHidden',
  copyDirectoryPath: 'menuCopyDirectoryPath',
  revealDirectory: 'menuRevealDirectory',
} as const satisfies Partial<Record<ActionKind, TextKey>>;

function labelKeyOf(action: PickerMenuAction): TextKey {
  if (action.kind === 'new') {
    return NEW_LABELS[action.item];
  }
  if (action.kind === 'setView') {
    return VIEW_LABELS[action.view];
  }
  if (action.kind === 'sortBy') {
    return SORT_LABELS[action.by];
  }
  return action.kind === 'sortDirection' ? DIRECTION_LABELS[action.dir] : PLAIN_LABELS[action.kind];
}

// 一项在弹出菜单里的 id：它要做的事原样写成字符串，选中时照 id 找回来
function idOf(action: PickerMenuAction): string {
  return JSON.stringify(action);
}

function flatten(entries: readonly PickerMenuEntry[]): PickerMenuAction[] {
  return entries.flatMap((entry) => {
    if (entry.kind === 'separator') {
      return [];
    }
    return entry.kind === 'group' ? flatten(entry.entries) : [entry.action];
  });
}

/** 这次菜单里有哪些项：点在一项上的那份，或者点在空白处的那份。 */
function entriesOf(state: PickerState, menu: OpenMenu): readonly PickerMenuEntry[] {
  const isLocalHost = state.hosts.find((host) => host.hostId === state.hostId)?.isLocal === true;
  const shared = { canPaste: canPaste(state), isLocalHost };
  if (menu.paths !== null) {
    return itemMenu({ ...shared, selectedCount: menu.paths.length });
  }
  const { view, order, shouldShowHidden } = state;
  return blankMenu({ ...shared, view, order, shouldShowHidden });
}

/** 选了菜单里的一项做什么。`paths` 是菜单对着的那几项，点在空白处时是空的。 */
function runAction(
  action: PickerMenuAction,
  context: MenuDeps & { readonly state: PickerState; readonly paths: readonly string[] },
): void {
  const { model, files, state, paths } = context;
  const [first] = paths;
  const { order } = state;
  const directory = state.listing.path;
  const runners: Readonly<Record<ActionKind, () => void>> = {
    open: () => first !== undefined && context.open(first),
    rename: () => first !== undefined && context.startRename(first),
    new: () => action.kind === 'new' && context.startNew(action.item),
    duplicate: () => files.duplicate(paths),
    cut: () => files.cut(paths),
    copy: () => files.copy(paths),
    paste: () => files.paste(false),
    copyPath: () => files.copyPath(first),
    reveal: () => files.reveal(first),
    trash: () => files.trash(paths),
    remove: () => files.askRemove(paths),
    copyDirectoryPath: () => files.copyPath(directory),
    revealDirectory: () => files.reveal(directory),
    toggleHidden: () =>
      void model.dispatch('setShowHidden', { shouldShowHidden: !state.shouldShowHidden }),
    setView: () =>
      action.kind === 'setView' && void model.dispatch('setView', { view: action.view }),
    sortBy: () =>
      action.kind === 'sortBy' &&
      void model.dispatch('setOrder', { order: { ...order, by: action.by } }),
    sortDirection: () =>
      action.kind === 'sortDirection' &&
      void model.dispatch('setOrder', { order: { ...order, dir: action.dir } }),
  };
  runners[action.kind]();
}

function menuLabelOf(
  props: PickerViewProps & { readonly menu: OpenMenu },
  context: ReturnType<typeof useTextContext>,
): string {
  const { paths } = props.menu;
  const { text } = context;
  if (paths === null) {
    return text.blankMenu;
  }
  const [first] = paths;
  const name = props.state.rows.find((row) => row.entry.path === first)?.entry.name;
  return paths.length === 1 && name !== undefined
    ? formatMessage(text.itemMenu, { name })
    : formatMessage(text.itemsMenu, { count: formatCount(paths.length, context.locale) });
}

/** 开着的右键菜单。选了一项就做那件事、关掉菜单。 */
export function PickerMenu(
  props: PickerViewProps & {
    readonly menu: OpenMenu;
    readonly deps: MenuDeps;
    readonly onClose: () => void;
  },
): ReactNode {
  const { state, menu } = props;
  const context = useTextContext();
  const shortcutLabelOf = useShortcutLabeler();
  const entries = entriesOf(state, menu);
  const toPopup = (entry: PickerMenuEntry): PopupMenuEntry => {
    if (entry.kind === 'separator') {
      return entry;
    }
    if (entry.kind === 'group') {
      return {
        kind: 'item',
        id: entry.group,
        label: context.text[GROUP_LABELS[entry.group]],
        submenu: entry.entries.map(toPopup),
      };
    }
    return {
      kind: 'item',
      id: idOf(entry.action),
      label: context.text[labelKeyOf(entry.action)],
      isDisabled: entry.isDisabled,
      isChecked: entry.isChecked,
      isDanger: entry.isDanger,
      shortcutLabel: entry.shortcutId === undefined ? undefined : shortcutLabelOf(entry.shortcutId),
    };
  };
  const choose = (id: string): void => {
    const action = flatten(entries).find((each) => idOf(each) === id);
    props.onClose();
    if (action !== undefined) {
      runAction(action, { ...props.deps, state, paths: menu.paths ?? [] });
    }
  };
  return (
    <PopupMenu
      label={menuLabelOf(props, context)}
      entries={entries.map(toPopup)}
      anchor={menu.anchor}
      onChoose={choose}
      onClose={props.onClose}
    />
  );
}
