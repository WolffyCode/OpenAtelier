import { formatMessage, type Locale, type ModelHandle, type ModelHandleOf } from '@openatelier/sdk';
import {
  Icon,
  IconButton,
  joinClassNames,
  subtleScrollbar,
  useModelState,
  useLocale,
  useShortcut,
  useText,
  type ViewProps,
} from '@openatelier/ui';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { treeMessages } from '../../../i18n/tree-messages.ts';
import type { treeModel, TreeState } from '../models/tree.ts';
import { archivedHeaderOf, visibleRowsOf } from '../models/tree-archived.ts';
import { keyActionOf, ROW_KEYS } from '../models/tree-keys.ts';
import { menuOfRow, type MenuSurface } from '../models/tree-menus.ts';
import {
  isNavigable,
  rowKeyCommand,
  selectingKeyCommand,
  stepKey,
  type RowKeyAction,
  type RowShortcutAction,
  type TreeCommandCall,
} from '../models/tree-navigation.ts';
import { conversationKeyOf, type TreeRow } from '../models/tree-rows.ts';
import { selectionKeysIn } from '../models/tree-selection.ts';
import { searchTree, type SearchHit, type SearchResult } from '../models/tree-search.ts';
import { ArchivedHeaderBar, NoArchived } from './tree-archived-view.tsx';
import {
  ArchiveConfirmBar,
  BackendBanner,
  NoticeBar,
  SelectionBar,
  UndoBar,
  useNow,
} from './tree-banner.tsx';
import { TreeMenu, type ChosenMenuEntry } from './tree-menu.tsx';
import { ROW_COLUMNS_STYLE, TreeRowView, type RowHandlers, type RowPress } from './tree-row.tsx';
import {
  SearchBox,
  SearchResults,
  type HitRowsContext,
  type SearchBoxActions,
} from './tree-search-view.tsx';
import styles from './tree.module.css';

type TreeHandle = ModelHandleOf<typeof treeModel>;
type Text = ReturnType<typeof treeMessages.pick>;

const MINUTE_MS = 60_000;
const TOP_ICON = 15;
const SKELETON_WIDTHS = ['62%', '48%', '71%', '55%'];
const TREE_ROLE = 'tree';
const PLAIN_BUTTON = 'button';
const NEW_CONVERSATION_ICON = 'pencil';
const SEARCH_ICON = 'search';
const ARCHIVED_ICON = 'archive';
const ARCHIVED_ICON_SIZE = 14;

interface OpenMenu {
  readonly rowKey: string;
  readonly anchor: { readonly x: number; readonly y: number };
}

/** 搜索时的结果和选中的那个结果。 */
interface SearchView {
  readonly result: SearchResult;
  readonly hits: readonly SearchHit[];
  readonly activeKey: string | null;
}

/** 行在列表里的 DOM 元素，键盘走到哪一行就把焦点给它。 */
type RowElements = RefObject<Map<string, HTMLDivElement>>;
// 连不上后台时列表保留、变暗
const OFFLINE_PHASE = 'offline';

// 命令的输入已经按模型的 schema 校验，这里按通用的句柄调，免得为每条命令各写一个分支
function run(model: TreeHandle, call: TreeCommandCall): void {
  const handle: ModelHandle = model;
  void handle.dispatch(call.command, call.input);
}

/** 在树的滚动区里把这一行滚进视野；不用 scrollIntoView，它会连画布一起滚。 */
function revealInBody(body: HTMLElement, row: HTMLElement): void {
  const rowTop = row.offsetTop;
  const rowBottom = rowTop + row.offsetHeight;
  if (rowTop < body.scrollTop) {
    body.scrollTop = rowTop;
    return;
  }
  if (rowBottom > body.scrollTop + body.clientHeight) {
    body.scrollTop = rowBottom - body.clientHeight;
  }
}

/** 能拿键盘焦点的那一行：选中的那一行还在列表里就是它，否则是第一行。 */
function focusKeyOf(rows: readonly TreeRow[], selectedKey: string | null): string | undefined {
  const selectedRow = rows.find((row) => row.key === selectedKey);
  return (selectedRow ?? rows.find(isNavigable))?.key;
}

const SECTION_NAME_KEYS = { pinned: 'pinned', projects: 'projects', chats: 'chats' } as const;

function menuLabelOf(row: TreeRow, text: Text): string {
  if (row.kind === 'project') {
    return formatMessage(text.menuOf, { name: row.name });
  }
  if (row.kind === 'conversation' || row.kind === 'archived') {
    return formatMessage(text.menuOf, { name: row.title ?? text.untitled });
  }
  const name = row.kind === 'section' ? text[SECTION_NAME_KEYS[row.section]] : text.chats;
  return formatMessage(text.menuOf, { name });
}

function useSearchView(state: TreeState): SearchView | undefined {
  return useMemo(() => {
    if (state.searchQuery === null) {
      return undefined;
    }
    const result = searchTree(state, state.data, state.searchQuery);
    const hits = result.groups.flatMap((group) => group.hits);
    const isSelectedHit = hits.some((hit) => hit.key === state.selectedKey);
    const activeKey = isSelectedHit ? state.selectedKey : (hits[0]?.key ?? null);
    return { result, hits, activeKey };
  }, [state]);
}

/** 对话行上的改名框和悬停按钮（归档、取消置顶）、已归档视图里的「恢复」。 */
function conversationHandlersOf(
  model: TreeHandle,
): Pick<RowHandlers, 'onRename' | 'onCancelRename' | 'onArchive' | 'onUnarchive' | 'onSetPinned'> {
  return {
    onRename: (row, title) => {
      if (row.kind === 'conversation') {
        void model.dispatch('renameConversation', {
          hostId: row.hostId,
          agentId: row.agentId,
          title,
        });
      }
    },
    onCancelRename: () => void model.dispatch('cancelRename', {}),
    onArchive: (row) => {
      if (row.kind === 'conversation') {
        void model.dispatch('archiveConversation', { hostId: row.hostId, agentId: row.agentId });
      }
    },
    onUnarchive: (row) => {
      if (row.kind === 'archived') {
        void model.dispatch('unarchiveConversation', { hostId: row.hostId, agentId: row.agentId });
      }
    },
    onSetPinned: (row, isPinned) => {
      if (row.kind === 'conversation') {
        void model.dispatch('setPinned', { hostId: row.hostId, agentId: row.agentId, isPinned });
      }
    },
  };
}

/** 列表现在的行，和在不在选择模式。 */
interface ListMode {
  readonly rows: readonly TreeRow[];
  readonly isSelecting: boolean;
  /** 菜单开在列表上还是搜索结果上（需求 0133）。 */
  readonly menuSurface: MenuSurface;
}

// 点一个对话算不算选择：在选择模式里点都算；不在时按着 ⇧（没按 ⌘）点是进选择模式（照内部引擎客户端侧栏的选择）
function isSelectionPress(row: TreeRow, press: RowPress, isSelecting: boolean): boolean {
  const isEnteringSelection = press.isRange && !press.hasCommandKey;
  return row.kind === 'conversation' && (isSelecting || isEnteringSelection);
}

function rowHandlersOf(
  model: TreeHandle,
  mode: ListMode,
  openMenu: (menu: OpenMenu) => void,
): RowHandlers {
  const { rows, isSelecting, menuSurface } = mode;
  return {
    onActivate: (row, press) => {
      if (isSelectionPress(row, press, isSelecting)) {
        void model.dispatch('pressInSelection', { key: row.key, isRange: press.isRange });
        return;
      }
      if (isNavigable(row)) {
        void model.dispatch('select', { key: row.key });
      }
      const call = rowKeyCommand(row, 'open', rows);
      if (call !== undefined) {
        run(model, call);
      }
    },
    onOpenInNewCard: (row) => {
      const call = rowKeyCommand(row, 'openInNewCard', rows);
      if (call !== undefined) {
        run(model, call);
      }
    },
    // 右键、「⋯」只对着这一行开菜单，选中不变（需求 0075）；选择模式里不出菜单
    onMenu: (row, anchor) => {
      if (!isSelecting && menuOfRow(row, menuSurface).length > 0) {
        openMenu({ rowKey: row.key, anchor });
      }
    },
    onAddProject: () => run(model, { command: 'addProject', input: {} }),
    ...conversationHandlersOf(model),
    onNewConversation: (row) => {
      const input =
        row.kind === 'project'
          ? { hostId: row.project.hostId, workspaceId: row.project.workspaceId }
          : {};
      run(model, { command: 'newConversation', input });
    },
  };
}

/** 键盘打开菜单时没有鼠标的位置：开在这一行的左下角。 */
function openMenuBelow(
  row: TreeRow | undefined,
  rowElements: RowElements,
  onMenu: RowHandlers['onMenu'],
): void {
  if (row === undefined) {
    return;
  }
  const box = rowElements.current.get(row.key)?.getBoundingClientRect();
  onMenu(row, { x: box?.left ?? 0, y: box?.bottom ?? 0 });
}

/**
 * agent对话树声明的快捷键里作用在选中那一行上的四条（需求 0045）：在新的 agent对话框中打开、停止、归档、打开这一行的菜单。
 * `row` 给 `undefined` 是现在不接：搜索时列表换成了搜索结果，没有选中的行。
 */
function useRowShortcuts(
  row:
    | { readonly run: (action: RowShortcutAction) => void; readonly openMenu: () => void }
    | undefined,
): void {
  useShortcut('openInNewCard', row === undefined ? undefined : () => row.run('openInNewCard'));
  useShortcut('stop', row === undefined ? undefined : () => row.run('stop'));
  useShortcut('archive', row === undefined ? undefined : () => row.run('archive'));
  useShortcut('rowMenu', row?.openMenu);
}

/**
 * 焦点在行上时的键盘：认下的键转成命令、不往外传；这一行上没意思的键照旧往外传（比如列表上的 Esc 交给外壳，
 * 已归档视图里的 Esc 是 `onBack`）。键盘把选中挪到哪一行，就把焦点给那一行并滚进视野；点鼠标选中的不抢焦点。
 */
function useListKeyboard(
  model: TreeHandle,
  list: {
    readonly rows: readonly TreeRow[];
    readonly selectedKey: string | null;
    readonly handlers: RowHandlers;
    readonly body: RefObject<HTMLDivElement | null>;
    readonly onBack: (() => void) | undefined;
    /** 选择模式里 ↩、⌘⌫ 是选上、归档选上的（需求 0088）。 */
    readonly isSelecting: boolean;
    /** 列表在不在：搜索时换成搜索结果，行上的键都不认。 */
    readonly isListening: boolean;
  },
): { readonly rowElements: RowElements; readonly onKeyDown: (event: KeyboardEvent) => void } {
  const { rows, selectedKey, handlers, body, onBack, isListening, isSelecting } = list;
  const keyCommandOf = isSelecting ? selectingKeyCommand : rowKeyCommand;
  const rowElements = useRef(new Map<string, HTMLDivElement>());
  const isKeyboardMove = useRef(false);
  useEffect(() => {
    const element = selectedKey === null ? undefined : rowElements.current.get(selectedKey);
    if (!isKeyboardMove.current || element === undefined || body.current === null) {
      return;
    }
    isKeyboardMove.current = false;
    element.focus({ preventScroll: true });
    revealInBody(body.current, element);
  }, [selectedKey, body]);
  const focusedRow = (): TreeRow | undefined =>
    rows.find((each) => each.key === focusKeyOf(rows, selectedKey));
  const openMenuOnFocused = (): void => openMenuBelow(focusedRow(), rowElements, handlers.onMenu);
  const runKey = (action: Exclude<RowKeyAction, 'back'> | RowShortcutAction): boolean => {
    const row = focusedRow();
    const call = row === undefined ? undefined : keyCommandOf(row, action, rows);
    if (call === undefined) {
      return false;
    }
    isKeyboardMove.current = true;
    run(model, call);
    return true;
  };
  const handleKey = (action: RowKeyAction): boolean => {
    if (action === 'back') {
      onBack?.();
      return onBack !== undefined;
    }
    return runKey(action);
  };
  useRowShortcuts(
    isListening ? { run: (action) => void runKey(action), openMenu: openMenuOnFocused } : undefined,
  );
  const onKeyDown = (event: KeyboardEvent): void => {
    const action = keyActionOf(ROW_KEYS, event);
    if (action !== undefined && handleKey(action)) {
      event.preventDefault();
      event.stopPropagation();
    }
  };
  return { rowElements, onKeyDown };
}

// 选了菜单里的一项：调命令的派它的命令，拷贝的派 copyText（要拷的字就是这一项带的，子菜单右边也显示它）；
// 导出为 Markdown 要带上现在的界面语言，文件里的字按它写
function runMenuEntry(model: TreeHandle, entry: ChosenMenuEntry, locale: Locale): void {
  if (entry.kind === 'copy') {
    void model.dispatch('copyText', { text: entry.text });
    return;
  }
  if (entry.call.command === 'exportMarkdown') {
    void model.dispatch('exportMarkdown', { ...entry.call.input, locale });
    return;
  }
  run(model, entry.call);
}

/**
 * 右键菜单开在哪一行、在哪；开着时那一行描一圈线。关掉时焦点回到那一行，搜索时回到搜索框（结果行拿不了焦点，
 * ↑↓ ↩ 都在框里认）。`rows` 是现在显示的行：列表上的行，或者搜索结果。
 */
function useRowMenu(
  model: TreeHandle,
  rows: readonly TreeRow[],
  surface: MenuSurface,
): {
  readonly menu: OpenMenu | null;
  readonly openMenu: (menu: OpenMenu) => void;
  readonly render: (text: Text, targets: FocusTargets) => ReactNode;
} {
  const [menu, setMenu] = useState<OpenMenu | null>(null);
  const locale = useLocale();
  const menuRow = rows.find((row) => row.key === menu?.rowKey);
  const render = (text: Text, targets: FocusTargets): ReactNode => {
    if (menu === null || menuRow === undefined) {
      return null;
    }
    const rowElement = targets.rowElements.current.get(menuRow.key);
    const close = (): void => {
      setMenu(null);
      const focusTarget = surface === 'search' ? targets.search.current : rowElement;
      focusTarget?.focus({ preventScroll: true });
    };
    return (
      <TreeMenu
        label={menuLabelOf(menuRow, text)}
        entries={menuOfRow(menuRow, surface)}
        anchor={menu.anchor}
        target={rowElement}
        onChoose={(entry) => {
          close();
          runMenuEntry(model, entry, locale);
        }}
        onClose={close}
      />
    );
  };
  return { menu, openMenu: setMenu, render };
}

function searchActionsOf(
  model: TreeHandle,
  search: SearchView | undefined,
  query: string | null,
): SearchBoxActions {
  const activeHit = search?.hits.find((hit) => hit.key === search.activeKey);
  return {
    onQuery: (nextQuery) => void model.dispatch('setSearchQuery', { query: nextQuery }),
    onStep: (direction) => {
      const keys = search?.hits.map((hit) => hit.key) ?? [];
      void model.dispatch('select', { key: stepKey(keys, search?.activeKey ?? null, direction) });
    },
    onOpen: () => {
      if (activeHit !== undefined) {
        void model.dispatch('openConversation', {
          hostId: activeHit.hostId,
          agentId: activeHit.agentId,
        });
      }
    },
    onEscape: () => {
      const isEmpty = query === null || query === '';
      if (isEmpty) {
        void model.dispatch('closeSearch', {});
        return;
      }
      void model.dispatch('setSearchQuery', { query: '' });
    },
    onClose: () => void model.dispatch('closeSearch', {}),
  };
}

function Skeleton(): ReactNode {
  return SKELETON_WIDTHS.map((width) => (
    <div key={width} className={styles.skeleton}>
      <i style={{ width }} />
    </div>
  ));
}

/** 顶上的「已归档」：归档图标加个数，进这棵树全部归档了的对话；没有归档的对话时不出。 */
function ArchivedButton(props: { readonly count: number; readonly onOpen: () => void }): ReactNode {
  const text = useText(treeMessages);
  if (props.count === 0) {
    return null;
  }
  const label = formatMessage(text.archivedButton, { count: props.count });
  return (
    <button
      type={PLAIN_BUTTON}
      className={styles.archivedButton}
      aria-label={label}
      title={label}
      onClick={props.onOpen}
    >
      <Icon name={ARCHIVED_ICON} size={ARCHIVED_ICON_SIZE} />
      <span>{props.count}</span>
    </button>
  );
}

function TopRow(props: {
  readonly archivedCount: number;
  readonly onNew: () => void;
  readonly onArchived: () => void;
  readonly onSearch: () => void;
}): ReactNode {
  const text = useText(treeMessages);
  return (
    <div className={styles.top}>
      <button type={PLAIN_BUTTON} className={styles.topButton} onClick={props.onNew}>
        <Icon name={NEW_CONVERSATION_ICON} size={TOP_ICON} />
        <span>{text.newConversation}</span>
      </button>
      <ArchivedButton count={props.archivedCount} onOpen={props.onArchived} />
      <IconButton
        icon={SEARCH_ICON}
        label={text.search}
        className={styles.barIconButton}
        onClick={props.onSearch}
      />
    </div>
  );
}

/** 把一行的元素记进 `rowElements`、拿掉时删掉：键盘焦点、菜单对着哪一行都按 key 找它。列表和搜索结果都用。 */
function rowRefOf(rowElements: RowElements, key: string): (element: HTMLDivElement | null) => void {
  return (element) => {
    if (element === null) {
      rowElements.current.delete(key);
      return;
    }
    rowElements.current.set(key, element);
  };
}

function RowList(props: {
  readonly rows: readonly TreeRow[];
  readonly state: TreeState;
  readonly focusKey: string | undefined;
  readonly menuRowKey: string | undefined;
  readonly nowMs: number;
  readonly handlers: RowHandlers;
  readonly rowElements: RowElements;
}): ReactNode {
  const { state, rowElements } = props;
  return props.rows.map((row) => (
    <TreeRowView
      key={row.key}
      ref={rowRefOf(rowElements, row.key)}
      row={row}
      isSelected={row.key === state.selectedKey}
      isFocusTarget={row.key === props.focusKey}
      isMenuOpen={row.key === props.menuRowKey}
      isFlashing={row.key === state.flashKey}
      isRenaming={row.key === state.renamingKey}
      isChecked={state.selection?.keys.includes(row.key) === true}
      nowMs={props.nowMs}
      handlers={props.handlers}
    />
  ));
}

function titleIn(
  state: TreeState,
  ref: { readonly hostId: string; readonly agentId: string },
): string | null {
  const conversation = state.data.conversations.find(
    ({ hostId, agent }) => hostId === ref.hostId && agent.id === ref.agentId,
  );
  return conversation?.agent.title ?? null;
}

function isRunningIn(state: TreeState, ref: { readonly hostId: string; readonly agentId: string }) {
  return state.data.conversations.some(
    ({ hostId, agent }) =>
      hostId === ref.hostId && agent.id === ref.agentId && agent.status === 'running',
  );
}

// 一个对话时写它的标题，几个时写选中的几个里有几个在跑
function confirmMessageOf(
  state: TreeState,
  pending: NonNullable<TreeState['pendingArchive']>,
  text: Text,
): string {
  const [only] = pending;
  if (pending.length === 1 && only !== undefined) {
    return formatMessage(text.confirmArchive, { title: titleIn(state, only) ?? text.untitled });
  }
  const running = pending.filter((ref) => isRunningIn(state, ref)).length;
  return formatMessage(text.confirmArchiveMany, { count: pending.length, running });
}

function undoMessageOf(archived: NonNullable<TreeState['lastArchived']>, text: Text): string {
  const [only] = archived;
  if (archived.length === 1 && only !== undefined) {
    return formatMessage(text.archivedOne, { title: only.title ?? text.untitled });
  }
  return formatMessage(text.archivedMany, { count: archived.length });
}

// 选上的里还在列表上的有几个：别处归档了的不算
function selectedCountOf(state: TreeState): number {
  if (state.selection === null) {
    return 0;
  }
  const listed = state.data.conversations.map(({ hostId, agent }) =>
    conversationKeyOf(hostId, agent.id),
  );
  return selectionKeysIn(state.selection, listed).length;
}

/** 树底下：归档前的「停止并归档？」，选择模式的「已选 N 项 · 归档 · ×」，归档后一会儿的「撤销」。 */
function TreeFooter(props: { readonly model: TreeHandle; readonly state: TreeState }): ReactNode {
  const text = useText(treeMessages);
  const { model, state } = props;
  const { pendingArchive, selection, lastArchived } = state;
  if (pendingArchive !== null) {
    return (
      <ArchiveConfirmBar
        message={confirmMessageOf(state, pendingArchive, text)}
        onConfirm={() => void model.dispatch('confirmArchive', {})}
        onCancel={() => void model.dispatch('cancelArchive', {})}
      />
    );
  }
  if (selection !== null) {
    return (
      <SelectionBar
        count={selectedCountOf(state)}
        onArchive={() => void model.dispatch('archiveSelected', {})}
        onExit={() => void model.dispatch('exitSelection', {})}
      />
    );
  }
  if (lastArchived === null) {
    return null;
  }
  const agentIds = lastArchived.map((each) => each.agentId);
  return (
    <UndoBar
      key={agentIds.join(' ')}
      message={undoMessageOf(lastArchived, text)}
      onUndo={() => void model.dispatch('undoArchive', {})}
      onExpire={() => void model.dispatch('dismissUndo', { agentIds })}
    />
  );
}

// 列表上的 Esc：选择模式里退出选择，已归档视图里回到列表，别处交给外壳
function backActionOf(model: TreeHandle, state: TreeState): (() => void) | undefined {
  if (state.selection !== null) {
    return () => void model.dispatch('exitSelection', {});
  }
  const isArchived = state.archivedView !== null;
  return isArchived ? () => void model.dispatch('closeArchived', {}) : undefined;
}

/** agent对话树里要拿焦点的几处。 */
interface FocusTargets {
  readonly body: RefObject<HTMLDivElement | null>;
  readonly search: RefObject<HTMLInputElement | null>;
  readonly rowElements: RowElements;
}

/** 焦点在页面本身上：谁都没拿着。 */
function isFocusOnPage(): boolean {
  return document.activeElement === null || document.activeElement === document.body;
}

/**
 * 搜索时正文（结果行、组名、底下那行字、「没有找到」、空白）拿不了焦点，↑↓ ↩ 都在搜索框里认：在正文里按下鼠标
 * 不把焦点从搜索框拿走，顺带挡掉中键按下后浏览器进自动滚动。输入框（结果里的改名框）除外，它要拿焦点打字。
 */
function keepFocusInSearchBox(event: MouseEvent<HTMLDivElement>): void {
  const isInInput = event.target instanceof HTMLInputElement;
  if (!isInInput) {
    event.preventDefault();
  }
}

/** 焦点该回哪要看的：列表上的行、选中的是哪一行、是不是在搜索。 */
interface FocusList {
  readonly rows: readonly TreeRow[];
  readonly selectedKey: string | null;
  readonly isSearching: boolean;
}

/**
 * 焦点回到树上的哪儿：搜索时是搜索框（结果行拿不了焦点，↑↓ ↩ 都在框里认，需求 0133）；
 * 列表上是选中的那一行，它不在正文里就是正文。
 */
function focusHomeOf(targets: FocusTargets, list: FocusList): HTMLElement | null | undefined {
  if (list.isSearching) {
    return targets.search.current;
  }
  const isSelectedShown = list.rows.some((row) => row.key === list.selectedKey);
  const selectedElement = isSelectedShown
    ? targets.rowElements.current.get(list.selectedKey ?? '')
    : undefined;
  return selectedElement ?? targets.body.current;
}

/**
 * 树里有焦点的东西被拿掉了（一行归档、恢复了，底下「停止并归档？」的确认条关了）时焦点掉到页面上，键盘就不归树了：
 * 这时把焦点交回树上（见 {@link focusHomeOf}）。每次画完都看一眼，确认条关掉时行没变也接得住。
 * 焦点在别的东西上时不抢；焦点离开过树（去了 agent对话框的输入框，或者点了空白处）就把记着的清掉，之后树里的东西没了也不把焦点拉回来；
 * 别的树没有拿过焦点，也不抢。回整棵树的根元素要挂的 `onFocus`、`onBlur`。
 */
function useRecoverLostFocus(targets: FocusTargets, list: FocusList): FocusWatch {
  const { body, search, rowElements } = targets;
  const { rows, selectedKey, isSearching } = list;
  const lastFocused = useRef<Element | null>(null);
  useEffect(() => {
    const focused = lastFocused.current;
    if (focused === null || focused.isConnected || !isFocusOnPage()) {
      return;
    }
    focusHomeOf({ body, search, rowElements }, { rows, selectedKey, isSearching })?.focus({
      preventScroll: true,
    });
  });
  return {
    onFocus: (event) => {
      lastFocused.current = event.target;
    },
    onBlur: (event) => {
      const next = event.relatedTarget;
      // 焦点去了树外面的东西（比如 agent对话框的输入框）：用户自己离开了树，之后树里的东西没了也不把焦点拉回来
      if (next instanceof Node) {
        if (!event.currentTarget.contains(next)) {
          lastFocused.current = null;
        }
        return;
      }
      // 焦点没去别的东西：用户点了空白处（原来那个还在），或者它被拿掉了（这才要接）。拿掉在这一刻还没生效，过一下再看
      queueMicrotask(() => {
        const left = lastFocused.current;
        if (left !== null && left.isConnected && isFocusOnPage()) {
          lastFocused.current = null;
        }
      });
    },
  };
}

/** 挂在整棵树的根元素上，记着焦点在树里的哪儿、什么时候离开了树。 */
interface FocusWatch {
  readonly onFocus: (event: FocusEvent) => void;
  readonly onBlur: (event: FocusEvent<HTMLDivElement>) => void;
}

/** 正文现在是哪一块：搜索结果、已归档视图，还是列表。 */
function bodyKindOf(state: TreeState): 'search' | 'archived' | 'list' {
  if (state.searchQuery !== null) {
    return 'search';
  }
  return state.archivedView === null ? 'list' : 'archived';
}

/** 改完名（或者取消）后焦点回到那一行（搜索时回到搜索框），键盘接着走；改名框拿走焦点前它在那一行上。 */
function useFocusAfterRename(
  renamingKey: string | null,
  targets: FocusTargets,
  list: FocusList,
): void {
  const { body, search, rowElements } = targets;
  const { rows, selectedKey, isSearching } = list;
  const wasRenaming = useRef(false);
  useEffect(() => {
    const isRenaming = renamingKey !== null;
    if (wasRenaming.current && !isRenaming) {
      focusHomeOf({ body, search, rowElements }, { rows, selectedKey, isSearching })?.focus({
        preventScroll: true,
      });
    }
    wasRenaming.current = isRenaming;
  }, [renamingKey, rows, selectedKey, isSearching, body, search, rowElements]);
}

/**
 * agent对话树的焦点：换了整块正文（进出搜索、已归档视图）时交给新的正文，改完名回到那一行（搜索时回搜索框），
 * 树里有焦点的东西被拿掉时接住。回整棵树的根元素要挂的 `onFocus`、`onBlur`。
 */
function useTreeFocus(
  state: TreeState,
  rows: readonly TreeRow[],
  targets: FocusTargets,
): FocusWatch {
  const bodyKind = bodyKindOf(state);
  const { body, search } = targets;
  // 换块时原来有焦点的那一行已经不在了
  useEffect(() => {
    const target = bodyKind === 'search' ? search.current : body.current;
    target?.focus({ preventScroll: true });
  }, [bodyKind, body, search]);
  const list = { rows, selectedKey: state.selectedKey, isSearching: bodyKind === 'search' };
  useFocusAfterRename(state.renamingKey, targets, list);
  return useRecoverLostFocus(targets, list);
}

/** agent对话树根元素上不变的属性：类名、行首几列的样式变量，和端到端认树自己画的部分用的 `data-agent-tree`。 */
const TREE_ROOT_PROPS = {
  className: styles.tree,
  style: ROW_COLUMNS_STYLE,
  'data-agent-tree': true,
};

/**
 * agent对话树：顶上「新对话」和搜索；下面「项目」「对话」两个分区。键盘分层：搜索框、菜单各自处理自己的键；
 * 焦点在行上时由列表处理，处理过的键不往外传；没用到的（比如行上的 Esc）照旧交给外壳。
 */
export function ConversationTreeView(props: ViewProps<TreeHandle>): ReactNode {
  const { model } = props;
  const state = useModelState(model);
  const text = useText(treeMessages);
  const nowMs = useNow(MINUTE_MS);
  const rows = useMemo(() => visibleRowsOf(state, state.data), [state]);
  const search = useSearchView(state);
  const isSearching = search !== undefined;
  const menuSurface: MenuSurface = isSearching ? 'search' : 'list';
  const bodyRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const rowMenu = useRowMenu(model, search?.hits ?? rows, menuSurface);
  const isSelecting = state.selection !== null;
  const handlers = rowHandlersOf(model, { rows, isSelecting, menuSurface }, rowMenu.openMenu);
  const keyboard = useListKeyboard(model, {
    rows,
    selectedKey: state.selectedKey,
    handlers,
    body: bodyRef,
    onBack: backActionOf(model, state),
    isListening: !isSearching,
    isSelecting,
  });
  const focusTargets = { body: bodyRef, search: searchRef, rowElements: keyboard.rowElements };
  const focusWatch = useTreeFocus(state, rows, focusTargets);
  return (
    <div {...TREE_ROOT_PROPS} {...focusWatch} data-selecting={isSelecting}>
      <TreeHeader model={model} state={state} search={search} searchRef={searchRef} />
      <div
        ref={bodyRef}
        role={isSearching ? undefined : TREE_ROLE}
        aria-label={text.tabTitle}
        className={joinClassNames(styles.body, subtleScrollbar)}
        data-dim={state.backend.phase === OFFLINE_PHASE}
        tabIndex={-1}
        onKeyDown={isSearching ? undefined : keyboard.onKeyDown}
        onMouseDown={isSearching ? keepFocusInSearchBox : undefined}
      >
        <TreeBody
          model={model}
          state={state}
          search={search}
          nowMs={nowMs}
          list={{
            rows,
            focusKey: focusKeyOf(rows, state.selectedKey),
            menuRowKey: rowMenu.menu?.rowKey,
            handlers,
            rowElements: keyboard.rowElements,
          }}
        />
      </div>
      <TreeFooter model={model} state={state} />
      {rowMenu.render(text, focusTargets)}
    </div>
  );
}

function TreeHeader(props: {
  readonly model: TreeHandle;
  readonly state: TreeState;
  readonly search: SearchView | undefined;
  readonly searchRef: RefObject<HTMLInputElement | null>;
}): ReactNode {
  const { model, state } = props;
  return (
    <>
      <BackendBanner
        backend={state.backend}
        onRetry={() => run(model, { command: 'retryConnection', input: {} })}
      />
      {state.notice === null ? null : (
        <NoticeBar
          notice={state.notice}
          onDismiss={() => void model.dispatch('dismissNotice', {})}
        />
      )}
      <TopBar {...props} />
    </>
  );
}

/** 正文上面那一条：平时是「新对话」和搜索按钮，搜索时是搜索框，已归档视图里是「‹ 已归档 N 个」。 */
function TopBar(props: {
  readonly model: TreeHandle;
  readonly state: TreeState;
  readonly search: SearchView | undefined;
  readonly searchRef: RefObject<HTMLInputElement | null>;
}): ReactNode {
  const { model, state, search } = props;
  if (search !== undefined) {
    return (
      <SearchBox
        query={state.searchQuery ?? ''}
        actions={searchActionsOf(model, search, state.searchQuery)}
        ref={props.searchRef}
      />
    );
  }
  if (state.archivedView !== null) {
    return (
      <ArchivedHeaderBar
        header={archivedHeaderOf(state, state.data, state.archivedView.scope)}
        onBack={() => void model.dispatch('closeArchived', {})}
        onShowAll={() => void model.dispatch('openArchived', { scope: null })}
      />
    );
  }
  return (
    <TopRow
      archivedCount={archivedHeaderOf(state, state.data, null).count}
      onNew={() => run(model, { command: 'newConversation', input: {} })}
      onArchived={() => void model.dispatch('openArchived', { scope: null })}
      onSearch={() => void model.dispatch('openSearch', {})}
    />
  );
}

/** 搜索结果的行用的：跟列表同一套行上的操作和行元素表，点一行打开那个对话。 */
function hitRowsOf(
  model: TreeHandle,
  state: TreeState,
  list: {
    readonly nowMs: number;
    readonly menuRowKey: string | undefined;
    readonly handlers: RowHandlers;
    readonly rowElements: RowElements;
  },
): HitRowsContext {
  return {
    nowMs: list.nowMs,
    menuRowKey: list.menuRowKey,
    renamingKey: state.renamingKey,
    handlers: list.handlers,
    rowRef: (key) => rowRefOf(list.rowElements, key),
    onOpen: (hit) =>
      void model.dispatch('openConversation', { hostId: hit.hostId, agentId: hit.agentId }),
  };
}

function TreeBody(props: {
  readonly model: TreeHandle;
  readonly state: TreeState;
  readonly search: SearchView | undefined;
  readonly nowMs: number;
  readonly list: {
    readonly rows: readonly TreeRow[];
    readonly focusKey: string | undefined;
    readonly menuRowKey: string | undefined;
    readonly handlers: RowHandlers;
    readonly rowElements: RowElements;
  };
}): ReactNode {
  const { model, state, search, nowMs, list } = props;
  if (search !== undefined) {
    return (
      <SearchResults
        result={search.result}
        query={state.searchQuery ?? ''}
        activeKey={search.activeKey}
        rows={hitRowsOf(model, state, { nowMs, ...list })}
      />
    );
  }
  const isLoading = state.backend.phase === 'starting' && state.data.conversations.length === 0;
  if (isLoading) {
    return <Skeleton />;
  }
  if (state.archivedView !== null && list.rows.length === 0) {
    return <NoArchived />;
  }
  return <RowList state={state} nowMs={nowMs} {...list} />;
}
