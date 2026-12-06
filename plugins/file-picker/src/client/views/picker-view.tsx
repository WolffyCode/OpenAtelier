// 文件选择器的界面（需求 0042、0047、0060）：标题行、左栏、工具栏、按看法画的目录内容（或者标签的列表）、路径栏、底栏，
// 和右键菜单、重名框、删除确认框；弹框能拖着改大小。键盘照 0028 的键盘表：声明成快捷键的（上一级、搜索、看法、拷贝、粘贴……，需求 0045）在 PickerView 里接，
// 方向键、↩、Esc、直接打字在目录内容上认
import { formatMessage } from '@openatelier/sdk';
import { useDisplayText, useModelState, useShortcut, type ViewProps } from '@openatelier/ui';
import {
  useLayoutEffect,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type Ref,
} from 'react';
import { pickerKeyCommand, type PickerCommand } from '../models/key-table.ts';
import type { PickerState } from '../models/picker-session.ts';
import { LIST_ROW_HEIGHT } from '../models/visible-range.ts';
import { ColumnsView } from './columns-view.tsx';
import type { RowMarks } from './entry-parts.tsx';
import { useFileActions, type FileActions } from './file-actions.ts';
import { IconsView } from './icons-view.tsx';
import { ListView, type RowActions, type RowExtras } from './list-view.tsx';
import {
  BusyBanner,
  EmptyMessage,
  FailureMessage,
  ReadingBanner,
  Skeleton,
} from './listing-states.tsx';
import { nameSlotOf, useNaming, type NameSlot } from './name-box.tsx';
import { PathBar } from './path-bar.tsx';
import { ConflictDialog, RemoveDialog } from './picker-dialogs.tsx';
import { PickerFooter } from './picker-footer.tsx';
import { PickerFrame } from './picker-frame.tsx';
import {
  useRowActions,
  useTextContext,
  useToast,
  type PickerHandle,
  type PickerViewProps,
} from './picker-hooks.ts';
import { Glyph, GLYPH } from './picker-icons.tsx';
import { PickerMenu, type OpenMenu } from './picker-menu.tsx';
import { PickerSidebar } from './picker-sidebar.tsx';
import { PickerToolbar } from './picker-toolbar.tsx';
import { SearchResults } from './search-results.tsx';
import { TaggedResults, useTaggedResults } from './tagged-results.tsx';
import { useSearch } from './use-search.ts';
import styles from './picker.module.css';

const TOAST_ROLE = 'status';
const NEW_FOLDER = 'folder';
const SELECTED_OPTION = '[role="option"][aria-selected="true"]';
// 键盘打开菜单时没有鼠标的位置：开在选中的那一项左下角往里一点，没选中时开在目录内容的左上角往里一点
const KEYBOARD_MENU_INSET = 24;
// 照界面设计第 3 节：连了两台以上才在标题行写现在读的是哪台
const MIN_HOSTS_TO_NAME = 2;

/** 目录内容上的按键要用到的：模型、状态、图标视图一行几格、怎么打开一项、按键的时刻。 */
interface KeyContext extends PickerViewProps {
  readonly gridColumns: number;
  readonly actions: RowActions;
  readonly at: number;
}

type CommandHandler = (command: PickerCommand, context: KeyContext) => boolean;

function run(
  command: 'expand' | 'collapse' | 'enterColumn' | 'leaveColumn' | 'confirm',
): CommandHandler {
  return (_command, context) => {
    void context.model.dispatch(command, {});
    return true;
  };
}

/** 打开焦点所在的一项，跟双击一样（没权限的目录只给提示）。 */
function openFocused(context: Pick<KeyContext, 'state' | 'actions'>): boolean {
  const { state } = context;
  const row = state.rows.find((each) => each.entry.path === state.selection.focus);
  if (row !== undefined) {
    context.actions.open(row);
  }
  return true;
}

/** `Esc`：先清搜索词，再取消多选；都没有时不处理，交给弹层关掉选择器。 */
function escape(context: KeyContext): boolean {
  const { model, state } = context;
  if (state.query !== '') {
    void model.dispatch('setQuery', { query: '' });
    return true;
  }
  if (state.selection.selected.size > 1) {
    void model.dispatch('clearSelection', {});
    return true;
  }
  return false;
}

const HANDLERS: Readonly<Record<PickerCommand['kind'], CommandHandler>> = {
  move: (command, context) => {
    if (command.kind !== 'move') {
      return false;
    }
    const step = command.step === 'row' ? context.gridColumns : 1;
    void context.model.dispatch('moveFocus', {
      delta: command.delta * step,
      isExtending: command.isExtending,
    });
    return true;
  },
  expand: run('expand'),
  collapse: run('collapse'),
  enterColumn: run('enterColumn'),
  leaveColumn: run('leaveColumn'),
  open: (_command, context) => openFocused(context),
  confirm: run('confirm'),
  escape: (_command, context) => escape(context),
  typeAhead: (command, { model, at }) => {
    if (command.kind === 'typeAhead') {
      void model.dispatch('typeAhead', { key: command.key, at });
    }
    return true;
  },
};

/** 焦点在目录内容上时的按键。 */
function handleContentKey(event: KeyboardEvent, context: KeyContext): void {
  const command = pickerKeyCommand(event, {
    view: context.state.view,
    mode: context.state.options.mode,
  });
  if (command !== undefined && HANDLERS[command.kind](command, context)) {
    event.preventDefault();
  }
}

function Header(props: { readonly state: PickerState }): ReactNode {
  const { state } = props;
  const display = useDisplayText();
  const { text } = useTextContext();
  const host = state.hosts.find((each) => each.hostId === state.hostId);
  const isNamingHost = state.hosts.length >= MIN_HOSTS_TO_NAME && host !== undefined;
  return (
    <header className={styles.header}>
      <h2 className={styles.title}>{display(state.options.title)}</h2>
      {state.options.subtitle === undefined ? null : (
        <span className={styles.subtitle}>{display(state.options.subtitle)}</span>
      )}
      {isNamingHost ? (
        <span className={styles.hostChip}>
          <Glyph name={host.isLocal ? GLYPH.laptop : GLYPH.desktop} />
          {formatMessage(text.hostChip, {
            name: host.hostId,
            where: host.isLocal ? text.localHost : text.remoteHost,
          })}
        </span>
      ) : null}
    </header>
  );
}

/** 按看法画目录内容。 */
interface ContentProps extends PickerViewProps {
  readonly actions: RowActions;
  readonly extras: RowExtras;
  readonly onColumnsChange: (columns: number) => void;
  readonly search: ReturnType<typeof useSearch>;
  readonly tagged: ReturnType<typeof useTaggedResults>;
}

function ChosenView(props: ContentProps): ReactNode {
  const { model, state, actions, extras } = props;
  if (state.view === 'icons') {
    return (
      <IconsView
        model={model}
        state={state}
        actions={actions}
        extras={extras}
        onColumnsChange={props.onColumnsChange}
      />
    );
  }
  if (state.view === 'columns') {
    return <ColumnsView model={model} state={state} actions={actions} marks={extras.marks} />;
  }
  return <ListView model={model} state={state} actions={actions} extras={extras} />;
}

// 看着标签时打字搜索，搜的还是当前目录和别处，清掉搜索词回到标签的列表
function isShowingTag(state: PickerState): state is PickerState & {
  readonly tagged: NonNullable<PickerState['tagged']>;
} {
  return state.tagged !== null && state.query.trim() === '';
}

function ContentView(props: ContentProps): ReactNode {
  const { state } = props;
  if (isShowingTag(state)) {
    return (
      <TaggedResults
        model={props.model}
        state={state}
        tagged={state.tagged}
        activeIndex={props.tagged.activeIndex}
        onOpen={props.tagged.open}
      />
    );
  }
  if (state.listing.status === 'failed') {
    return <FailureMessage model={props.model} state={state} />;
  }
  if (state.query.trim() !== '') {
    return (
      <SearchResults
        model={props.model}
        state={state}
        activeIndex={props.search.activeIndex}
        onOpen={props.search.openResult}
      />
    );
  }
  return (
    <>
      <ChosenView {...props} />
      {state.rows.length === 0 ? (
        <Skeleton listing={state.listing} top={state.view === 'list' ? LIST_ROW_HEIGHT : 0} />
      ) : null}
      <EmptyMessage state={state} />
    </>
  );
}

/** 中间一栏：工具栏、「正在读」「正在拷贝」、目录内容（按键、空白处的右键在这里）、路径栏。 */
function MainColumn(
  props: Omit<ContentProps, 'tagged'> & {
    readonly keyContext: KeyContext;
    readonly contentRef: Ref<HTMLDivElement>;
    readonly searchRef: Ref<HTMLInputElement>;
    readonly onBlankMenu: (event: MouseEvent) => void;
  },
): ReactNode {
  const { model, state, keyContext } = props;
  const tagged = useTaggedResults({ model, state });
  const onKeyDown = (event: KeyboardEvent): void => {
    if (isShowingTag(state)) {
      tagged.onKeyDown(event);
      return;
    }
    handleContentKey(event, { ...keyContext, at: event.timeStamp });
  };
  return (
    <div className={styles.main}>
      <PickerToolbar
        model={model}
        state={state}
        searchRef={props.searchRef}
        onSearchKeyDown={props.search.onKeyDown}
      />
      <ReadingBanner state={state} />
      <BusyBanner busy={state.busy} />
      <div
        ref={props.contentRef}
        tabIndex={-1}
        className={styles.content}
        onKeyDown={onKeyDown}
        onContextMenu={props.onBlankMenu}
      >
        <ContentView {...props} tagged={tagged} />
      </div>
      <PathBar model={model} state={state} />
    </div>
  );
}

/** 目录内容现在是不是照当前目录画着的（不是读失败的样子、不是搜索结果、不是标签的列表）：这时才有右键菜单。 */
function isBrowsing(state: PickerState): boolean {
  return state.listing.status !== 'failed' && state.query.trim() === '' && state.tagged === null;
}

/**
 * 画每一项时除了状态以外要知道的：被剪切了、还没贴的那几项（只算这台电脑上的）变淡，右键菜单正对着的画一圈，名字框画在哪。
 */
function extrasOf(
  state: PickerState,
  shown: { readonly menu: OpenMenu | null; readonly nameSlot: NameSlot | undefined },
): RowExtras {
  const { clipboard } = state;
  const isCutHere = clipboard?.mode === 'cut' && clipboard.hostId === state.hostId;
  const marks: RowMarks = {
    cut: new Set(isCutHere ? clipboard.items.map((item) => item.path) : []),
    menuTargets: new Set(shown.menu?.paths ?? []),
  };
  return { marks, nameSlot: shown.nameSlot };
}

/**
 * 右键菜单开在哪、对着谁。右键点一项：它不在选中的几项里就先选中它（点不中的项选不上，照样对它出菜单）；
 * 键盘打开时对着选中的几项，没选中就是空白处的菜单。
 */
function useMenu(props: PickerViewProps & { readonly content: HTMLElement | null }) {
  const { model, state, content } = props;
  const [menu, setMenu] = useState<OpenMenu | null>(null);
  const openOnRow: RowActions['menu'] = (row, anchor) => {
    const { path } = row.entry;
    const isSelected = state.selection.selected.has(path);
    if (!isSelected && row.canClick) {
      void model.dispatch('click', { path, gesture: 'single' });
    }
    setMenu({ anchor, paths: isSelected ? [...state.selection.selected] : [path] });
  };
  const openOnBlank = (event: MouseEvent): void => {
    if (!isBrowsing(state)) {
      return;
    }
    event.preventDefault();
    setMenu({ anchor: { x: event.clientX, y: event.clientY }, paths: null });
  };
  const openByKeyboard = (): void => {
    if (!isBrowsing(state) || content === null) {
      return;
    }
    const selected = [...state.selection.selected];
    const row = selected.length === 0 ? null : content.querySelector(SELECTED_OPTION);
    const box = (row ?? content).getBoundingClientRect();
    const anchor = {
      x: box.left + KEYBOARD_MENU_INSET,
      y: row === null ? box.top + KEYBOARD_MENU_INSET : box.bottom,
    };
    setMenu({ anchor, paths: row === null ? null : selected });
  };
  return { menu, openOnRow, openOnBlank, openByKeyboard, close: () => setMenu(null) };
}

/** 选择器声明的快捷键里交给视图的那几条（需求 0045），选择器开着时焦点在哪儿都算。搜索框的两条在 PickerView 里接。 */
function useBrowseShortcuts(
  props: PickerViewProps & {
    readonly actions: RowActions;
    readonly startNew: ReturnType<typeof useNaming>['startNew'];
  },
): void {
  const { model, state, actions } = props;
  useShortcut('open', () => void openFocused({ state, actions }));
  useShortcut('newFolder', () => props.startNew(NEW_FOLDER));
  useShortcut('toggleHidden', () => {
    void model.dispatch('setShowHidden', { shouldShowHidden: !state.shouldShowHidden });
  });
}

/** 对选中的项做的那几条快捷键各做什么。 */
function fileShortcutHandlers(
  files: FileActions,
  context: { readonly selected: readonly string[]; readonly openMenu: () => void },
) {
  const { selected } = context;
  const [first] = selected;
  return {
    copy: () => files.copy(selected),
    cut: () => files.cut(selected),
    paste: () => files.paste(false),
    moveHere: () => files.paste(true),
    duplicate: () => files.duplicate(selected),
    copyPath: () => files.copyPath(selected.length === 1 ? first : undefined),
    trash: () => files.trash(selected),
    remove: () => files.askRemove(selected),
    menu: context.openMenu,
  };
}

/**
 * 接上对选中的项做的那几条快捷键（需求 0047）。正在起名字、搜索结果里、目录读失败时不接：这些键没有对着的东西。
 */
function useFileShortcuts(props: {
  readonly state: PickerState;
  readonly files: FileActions;
  readonly isNaming: boolean;
  readonly openMenu: () => void;
}): void {
  const { state, openMenu } = props;
  const handlers = fileShortcutHandlers(props.files, {
    selected: [...state.selection.selected],
    openMenu,
  });
  const isListening = isBrowsing(state) && !props.isNaming;
  const handlerOf = (id: keyof typeof handlers) => (isListening ? handlers[id] : undefined);
  useShortcut('copy', handlerOf('copy'));
  useShortcut('cut', handlerOf('cut'));
  useShortcut('paste', handlerOf('paste'));
  useShortcut('moveHere', handlerOf('moveHere'));
  useShortcut('duplicate', handlerOf('duplicate'));
  useShortcut('copyPath', handlerOf('copyPath'));
  useShortcut('trash', handlerOf('trash'));
  useShortcut('remove', handlerOf('remove'));
  useShortcut('menu', handlerOf('menu'));
}

/** 盖在选择器上面的几样：右键菜单、重名框、删除确认框、小提示。 */
function Layers(
  props: PickerViewProps & {
    readonly menu: ReturnType<typeof useMenu>;
    readonly files: FileActions;
    readonly naming: ReturnType<typeof useNaming>;
    readonly actions: RowActions;
    readonly toast: string | null;
    readonly focusContent: () => void;
  },
): ReactNode {
  const { model, state, menu, files, naming } = props;
  const open = (path: string): void => {
    const row = state.rows.find((each) => each.entry.path === path);
    if (row !== undefined) {
      props.actions.open(row);
    }
  };
  // 菜单、框关掉以后焦点回到目录内容，键盘接着能用
  const thenFocus = (act: () => void) => () => {
    act();
    props.focusContent();
  };
  const { startNew, startRename } = naming;
  return (
    <>
      {menu.menu === null ? null : (
        <PickerMenu
          model={model}
          state={state}
          menu={menu.menu}
          deps={{ model, files, startNew, startRename, open }}
          onClose={thenFocus(menu.close)}
        />
      )}
      {state.conflict === null ? null : (
        <ConflictDialog
          name={state.conflict.name}
          onResolve={(choice) => thenFocus(() => files.resolveConflict(choice))()}
        />
      )}
      {files.removal === null ? null : (
        <RemoveDialog
          removal={files.removal}
          onConfirm={thenFocus(files.confirmRemove)}
          onCancel={thenFocus(files.cancelRemove)}
        />
      )}
      {props.toast === null ? null : (
        <div role={TOAST_ROLE} className={styles.toast}>
          {props.toast}
        </div>
      )}
    </>
  );
}

/** 文件选择器的界面。打开时焦点在目录内容上，键盘马上能用。 */
export function PickerView(props: ViewProps<PickerHandle>): ReactNode {
  const { model } = props;
  const state = useModelState(model);
  const [toast, showToast] = useToast();
  const [gridColumns, setGridColumns] = useState(1);
  const [content, setContent] = useState<HTMLDivElement | null>(null);
  const [searchInput, setSearchInput] = useState<HTMLInputElement | null>(null);
  useLayoutEffect(() => {
    content?.focus({ preventScroll: true });
  }, [content]);
  const focusContent = (): void => content?.focus({ preventScroll: true });
  const menu = useMenu({ model, state, content });
  const actions: RowActions = {
    ...useRowActions({ model, state, showToast }),
    menu: menu.openOnRow,
  };
  const search = useSearch({ model, state, actions, showToast, searchInput, focusContent });
  const naming = useNaming({ model, state, showToast, focusContent });
  const files = useFileActions({ model, state, showToast });
  const keyContext: KeyContext = { model, state, gridColumns, actions, at: 0 };
  useShortcut('focusSearch', () => searchInput?.focus({ preventScroll: true }));
  useShortcut('goToFolder', search.goToFolder);
  useBrowseShortcuts({ model, state, actions, startNew: naming.startNew });
  const isNaming = naming.naming !== null;
  useFileShortcuts({ state, files, isNaming, openMenu: menu.openByKeyboard });
  const extras = extrasOf(state, { menu: menu.menu, nameSlot: nameSlotOf(naming) });
  return (
    <PickerFrame model={model} savedSize={state.size}>
      <Header state={state} />
      <div className={styles.body}>
        <PickerSidebar model={model} state={state} />
        <MainColumn
          model={model}
          state={state}
          actions={actions}
          extras={extras}
          onColumnsChange={setGridColumns}
          search={search}
          keyContext={keyContext}
          contentRef={setContent}
          searchRef={setSearchInput}
          onBlankMenu={menu.openOnBlank}
        />
      </div>
      <PickerFooter model={model} state={state} />
      <Layers
        model={model}
        state={state}
        menu={menu}
        files={files}
        naming={naming}
        actions={actions}
        toast={toast}
        focusContent={focusContent}
      />
    </PickerFrame>
  );
}
