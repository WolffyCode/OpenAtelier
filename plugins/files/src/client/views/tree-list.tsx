// 树的行：只画看得见的那几十行；滚动时上级文件夹贴在顶上；方向键在行之间走；新建、改名时那一行是名字框，右键出这一行的菜单；
// 剪切了的行画淡一点，能拖到别的文件夹里
import { formatMessage, type ModelHandleOf } from '@openatelier/sdk';
import {
  Icon,
  joinClassNames,
  subtleScrollbar,
  useScrollViewport,
  useShortcut,
  useText,
} from '@openatelier/ui';
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { messages } from '../../../i18n/messages.ts';
import type { FileTreeModel } from '../models/tree.ts';
import { ROW_KEYS, TYPE_TO_FIND_RESET_MS } from '../models/tree-keys.ts';
import type { EntryRow, TreeRow } from '../models/tree-rows.ts';
import type { FileTreeState } from '../models/tree-state.ts';
import { ROW_HEIGHT, rowsInView, scrollTopToReveal, stickyRows } from '../models/visible-range.ts';
import type { TreeEditing } from '../models/tree-edit.ts';
import { isCutPath } from '../models/tree-transfer.ts';
import { FileIcon } from './file-icon.tsx';
import { failureText } from './failure-text.ts';
import styles from './files.module.css';
import { NameBox } from './name-box.tsx';
import { useRowDrag, type DragView } from './row-drag.ts';
import { copySelectedPaths, RowMenu, type OpenRowMenu } from './row-menu.tsx';

/** 目录树模型的句柄。 */
export type FileTreeHandle = ModelHandleOf<FileTreeModel>;

interface TreeProps {
  readonly model: FileTreeHandle;
  readonly state: FileTreeState;
}

// 每层往里缩这么多，缩进线画在上一层三角的正中
const INDENT_PX = 12;
const ROW_INSET_PX = 4;
const GUIDE_OFFSET_PX = 11;
const TREE_ROLE = 'tree';
const ITEM_ROLE = 'treeitem';
const CHEVRON_ICON = 'chevron-right';
const STICKY_TEST_ID = 'sticky-row';
const CHEVRON_SIZE = 14;
const NOT_FOUND = -1;
// 跟着指针的标签离指针这么远，不挡住指针下面那一行
const GHOST_OFFSET_PX = 12;

// 要滚到眼前的那一行（键盘走到的、打字定位到的、退出搜索时定位的）出现在行里时滚过去（让出贴在顶上的那几层），报一声；
// 点出来的本来就看得见，盘上变了也不追着滚
function useReveal(
  model: FileTreeHandle,
  state: FileTreeState,
  scrollerRef: RefObject<HTMLElement | null>,
): void {
  const { pendingReveal, rows } = state;
  useEffect(() => {
    const scroller = scrollerRef.current;
    const index =
      pendingReveal === null ? NOT_FOUND : rows.findIndex((row) => row.key === pendingReveal);
    if (scroller === null || index === NOT_FOUND) {
      return;
    }
    const stickyCount = stickyRows(rows, scroller.scrollTop).length;
    const viewport = { scrollTop: scroller.scrollTop, height: scroller.clientHeight, stickyCount };
    scroller.scrollTop = scrollTopToReveal(index, viewport);
    void model.dispatch('revealDone', {});
  }, [model, pendingReveal, rows, scrollerRef]);
}

/** 名字里命中的字（搜索时）标出来。 */
function HighlightedName(props: {
  readonly name: string;
  readonly hits: readonly number[];
}): ReactNode {
  const { name, hits } = props;
  if (hits.length === 0) {
    return <span className={styles.name}>{name}</span>;
  }
  // host 给的位置按字符串下标算（跟 JS 的下标一样），按下标切成命中、没命中的几段
  const hitSet = new Set(hits);
  const parts: { text: string; isHit: boolean }[] = [];
  let start = 0;
  for (let at = 1; at <= name.length; at += 1) {
    const isRunOver = at === name.length || hitSet.has(at) !== hitSet.has(start);
    if (isRunOver) {
      parts.push({ text: name.slice(start, at), isHit: hitSet.has(start) });
      start = at;
    }
  }
  return (
    <span className={styles.name}>
      {parts.map((part, index) =>
        part.isHit ? (
          <mark key={index} className={styles.hit}>
            {part.text}
          </mark>
        ) : (
          <span key={index}>{part.text}</span>
        ),
      )}
    </span>
  );
}

function Guides(props: { readonly depth: number }): ReactNode {
  return Array.from({ length: props.depth }, (_unused, level) => (
    <span
      key={level}
      className={styles.guide}
      style={{ left: ROW_INSET_PX + level * INDENT_PX + GUIDE_OFFSET_PX }}
    />
  ));
}

function Twisty(props: { readonly row: EntryRow }): ReactNode {
  const { row } = props;
  if (row.isLoading) {
    return (
      <span className={styles.twisty}>
        <span className={styles.spinner} />
      </span>
    );
  }
  if (!row.isFolder) {
    return <span className={styles.twisty} />;
  }
  return (
    <span className={styles.twisty} data-expanded={row.isExpanded}>
      <Icon name={CHEVRON_ICON} size={CHEVRON_SIZE} />
    </span>
  );
}

/** 一行里画什么；`naming` 给了就是这一行正在起名字（新建的那一行、改名的那一行），名字换成名字框。 */
function RowContent(props: {
  readonly row: TreeRow;
  readonly naming?: { readonly model: FileTreeHandle; readonly editing: TreeEditing } | undefined;
}): ReactNode {
  const text = useText(messages);
  const { row, naming } = props;
  if (row.kind === 'draft') {
    return (
      <>
        <span className={styles.twisty} />
        {naming === undefined ? null : <NameBox model={naming.model} editing={naming.editing} />}
      </>
    );
  }
  if (row.kind === 'failure') {
    return (
      <>
        <span className={styles.twisty} />
        <span className={joinClassNames(styles.name, styles.failure)}>
          {failureText(row.failure, text)}
        </span>
      </>
    );
  }
  if (naming !== undefined) {
    return (
      <>
        <Twisty row={row} />
        <NameBox model={naming.model} editing={naming.editing} />
      </>
    );
  }
  return (
    <>
      <Twisty row={row} />
      <FileIcon name={row.entry.name} isFolder={row.isFolder} isExpanded={row.isExpanded} />
      <HighlightedName name={row.entry.name} hits={row.hits} />
    </>
  );
}

// 这一行是不是正在起名字的那一行：新建时是名字框那一行，改名时是被改的那一行
function namingOf(
  model: FileTreeHandle,
  state: FileTreeState,
  row: TreeRow,
): { readonly model: FileTreeHandle; readonly editing: TreeEditing } | undefined {
  const { editing } = state;
  const isDraftRow = editing?.kind === 'create' && row.kind === 'draft';
  const isRenamedRow = editing?.kind === 'rename' && row.key === editing.path;
  return editing !== null && (isDraftRow || isRenamedRow) ? { model, editing } : undefined;
}

function isSelectedAt(state: FileTreeState, index: number): boolean {
  const row = state.rows[index];
  return row !== undefined && state.selection.selected.has(row.key);
}

/** 行上的事：右键出菜单、按下开始拖、拖完松手那一下点击要不要吞掉。 */
interface RowHandlers {
  readonly openMenu: (menu: OpenRowMenu) => void;
  readonly onPointerDown: (event: PointerEvent<HTMLElement>, row: TreeRow) => void;
  readonly shouldSwallowClick: () => boolean;
}

/** 拖着时要放进的那个文件夹在第几行到第几行（它自己和它下面看得见的那些行，不含 `end`）。 */
interface DropRange {
  readonly first: number;
  readonly end: number;
}

function dropRangeOf(rows: readonly TreeRow[], drag: DragView | null): DropRange | null {
  const target = drag === null ? undefined : rows[drag.targetIndex];
  if (drag === null || !drag.isAllowed || target === undefined) {
    return null;
  }
  const after = rows.findIndex(
    (row, index) => index > drag.targetIndex && row.depth <= target.depth,
  );
  return { first: drag.targetIndex, end: after === NOT_FOUND ? rows.length : after };
}

function clickHandler(
  model: FileTreeHandle,
  row: TreeRow,
  shouldSwallowClick: () => boolean,
): (event: MouseEvent) => void {
  return (event) => {
    // 拖完松手不算点了这一行
    if (row.kind !== 'entry' || shouldSwallowClick()) {
      return;
    }
    const isToggle = event.metaKey || event.ctrlKey;
    const isRange = event.shiftKey;
    void model.dispatch('clickRow', { path: row.key, isToggle, isRange });
    if (!isToggle && !isRange) {
      const placement = event.altKey ? 'new-card' : 'rule';
      void model.dispatch('openRow', { path: row.key, placement });
    }
  };
}

function contextMenuHandler(
  model: FileTreeHandle,
  state: FileTreeState,
  target: { readonly row: TreeRow; readonly openMenu: (menu: OpenRowMenu) => void },
): (event: MouseEvent<HTMLElement>) => void {
  return (event) => {
    const { row, openMenu } = target;
    // 不管有没有菜单都拦掉，外壳就不再拿这次右键出卡片的菜单（需求 0075 的规矩）
    event.preventDefault();
    if (row.kind !== 'entry') {
      return;
    }
    // 右键没选中的行先只选中它；右键选中的行不动选中，菜单对着它，移到废纸篓对着整个选中（照 VS Code）
    if (!state.selection.selected.has(row.key)) {
      void model.dispatch('clickRow', { path: row.key, isToggle: false, isRange: false });
    }
    openMenu({ row, anchor: { x: event.clientX, y: event.clientY }, target: event.currentTarget });
  };
}

/** 一行画成什么样：选中（相邻的连成一块）、键盘停着、剪切了、拖着时在不在要放进的那个文件夹里。 */
function rowLookOf(
  state: FileTreeState,
  place: { readonly row: TreeRow; readonly index: number; readonly dropRange: DropRange | null },
): Readonly<Record<`data-${string}`, boolean | string | undefined>> {
  const { row, index, dropRange } = place;
  const isSelected = isSelectedAt(state, index);
  const isDropInside = dropRange !== null && index >= dropRange.first && index < dropRange.end;
  return {
    'data-selected': isSelected,
    'data-join-previous': isSelected && isSelectedAt(state, index - 1),
    'data-join-next': isSelected && isSelectedAt(state, index + 1),
    'data-cursor': state.selection.focus === row.key && !isSelected,
    'data-path': row.kind === 'entry' ? row.key : undefined,
    'data-cut': isCutPath(state.clipboard, row.key),
    'data-drop-target': dropRange?.first === index,
    'data-drop-inside': isDropInside,
  };
}

function TreeRowView(
  props: TreeProps & {
    readonly index: number;
    readonly handlers: RowHandlers;
    readonly dropRange: DropRange | null;
  },
): ReactNode {
  const { model, state, index, handlers, dropRange } = props;
  const row = state.rows[index];
  if (row === undefined) {
    return null;
  }
  const isSelected = isSelectedAt(state, index);
  return (
    <div
      role={ITEM_ROLE}
      className={styles.row}
      style={{ top: index * ROW_HEIGHT, paddingLeft: ROW_INSET_PX + row.depth * INDENT_PX }}
      aria-level={row.depth + 1}
      aria-selected={isSelected}
      aria-expanded={row.kind === 'entry' && row.isFolder ? row.isExpanded : undefined}
      {...rowLookOf(state, { row, index, dropRange })}
      // ⇧ 点连选时浏览器会顺手选中一段文字，按下时拦掉
      onMouseDown={(event) => event.shiftKey && event.preventDefault()}
      onPointerDown={(event) => handlers.onPointerDown(event, row)}
      onClick={clickHandler(model, row, handlers.shouldSwallowClick)}
      onContextMenu={contextMenuHandler(model, state, { row, openMenu: handlers.openMenu })}
    >
      <Guides depth={row.depth} />
      <RowContent row={row} naming={namingOf(model, state, row)} />
    </div>
  );
}

function StickyRows(
  props: TreeProps & {
    readonly indexes: readonly number[];
    readonly scrollerRef: RefObject<HTMLElement | null>;
  },
): ReactNode {
  const { state, indexes, scrollerRef } = props;
  if (indexes.length === 0) {
    return null;
  }
  return (
    <div className={styles.stickyLayer}>
      <div className={styles.stickyRows}>
        {indexes.map((index) => {
          const row = state.rows[index];
          return row?.kind === 'entry' ? (
            <div
              key={row.key}
              data-testid={STICKY_TEST_ID}
              className={styles.stickyRow}
              style={{ paddingLeft: ROW_INSET_PX + row.depth * INDENT_PX }}
              onClick={() => scrollerRef.current?.scrollTo({ top: index * ROW_HEIGHT })}
            >
              <Guides depth={row.depth} />
              <RowContent row={row} />
            </div>
          ) : null;
        })}
      </div>
    </div>
  );
}

type KeyAction = (model: FileTreeHandle, isExtend: boolean, pageSize: number) => Promise<unknown>;

const KEY_ACTIONS: Readonly<Record<string, KeyAction>> = {
  [ROW_KEYS.previous]: (model, isExtend) => model.dispatch('moveFocusBy', { offset: -1, isExtend }),
  [ROW_KEYS.next]: (model, isExtend) => model.dispatch('moveFocusBy', { offset: 1, isExtend }),
  [ROW_KEYS.pageUp]: (model, isExtend, pageSize) =>
    model.dispatch('moveFocusBy', { offset: -pageSize, isExtend }),
  [ROW_KEYS.pageDown]: (model, isExtend, pageSize) =>
    model.dispatch('moveFocusBy', { offset: pageSize, isExtend }),
  [ROW_KEYS.first]: (model, isExtend) => model.dispatch('moveFocusTo', { edge: 'first', isExtend }),
  [ROW_KEYS.last]: (model, isExtend) => model.dispatch('moveFocusTo', { edge: 'last', isExtend }),
  [ROW_KEYS.expand]: (model) => model.dispatch('expandOrEnter', {}),
  [ROW_KEYS.collapse]: (model) => model.dispatch('collapseOrLeave', {}),
  [ROW_KEYS.open]: (model) => model.dispatch('openFocused', { placement: 'rule' }),
  [ROW_KEYS.rename]: (model) => model.dispatch('beginRename', {}),
  [ROW_KEYS.clearCut]: (model) => model.dispatch('clearCut', {}),
};

/** 打字定位攒着的字和最后一次打字的时刻。 */
interface TypedText {
  typed: string;
  at: number;
}

// 不按修饰键、能打出一个字的键（空格是打开，不算）
function typedCharacterOf(event: KeyboardEvent): string | null {
  const hasModifier = event.metaKey || event.ctrlKey || event.altKey;
  const isCharacter = event.key.length === 1 && event.key !== ' ';
  return hasModifier || !isCharacter ? null : event.key;
}

function typeToFind(event: KeyboardEvent, model: FileTreeHandle, typedText: TypedText): void {
  const character = typedCharacterOf(event);
  if (character === null) {
    return;
  }
  event.preventDefault();
  const isFresh = event.timeStamp - typedText.at > TYPE_TO_FIND_RESET_MS;
  typedText.typed = isFresh ? character : typedText.typed + character;
  typedText.at = event.timeStamp;
  void model.dispatch('typeToFind', { typed: typedText.typed });
}

function handleKey(
  event: KeyboardEvent,
  target: {
    readonly model: FileTreeHandle;
    readonly pageSize: number;
    readonly typedText: TypedText;
  },
): void {
  const { model, pageSize } = target;
  const hasCommandModifier = event.metaKey || event.ctrlKey || event.altKey;
  const action = KEY_ACTIONS[event.key];
  if (action === undefined || hasCommandModifier) {
    typeToFind(event, model, target.typedText);
    return;
  }
  event.preventDefault();
  void action(model, event.shiftKey, pageSize);
}

// 由视图接的快捷键：拷贝路径要写系统剪贴板，粘贴要带界面语言里的「副本」，模型都碰不到。没选中、剪贴板空着时不接，
// 按键照旧往外走
function useViewShortcuts(model: FileTreeHandle, state: FileTreeState, copyWord: string): void {
  const hasSelection = state.selection.selected.size > 0;
  const canPaste = state.clipboard !== null;
  const copyPaths = (form: 'absolute' | 'relative') =>
    hasSelection ? () => copySelectedPaths(model, state, form) : undefined;
  const paste = (shouldMove: boolean) =>
    canPaste ? () => void model.dispatch('paste', { shouldMove, copyWord }) : undefined;
  useShortcut('copyPath', copyPaths('absolute'));
  useShortcut('copyRelativePath', copyPaths('relative'));
  useShortcut('paste', paste(false));
  useShortcut('pasteMove', paste(true));
}

function indexesIn(range: { readonly first: number; readonly end: number }): number[] {
  return Array.from({ length: range.end - range.first }, (_unused, offset) => range.first + offset);
}

/** 拖着时跟着指针的标签：一项写它的名字，几项写几项；拷的时候带个加号。 */
function DragGhost(props: { readonly drag: DragView }): ReactNode {
  const { drag } = props;
  const text = useText(messages);
  const [first] = drag.items;
  const label =
    drag.items.length === 1 && first !== undefined
      ? first.name
      : formatMessage(text.dragCount, { count: drag.items.length });
  return (
    <div
      className={styles.dragGhost}
      data-copy={drag.isCopy}
      data-allowed={drag.isAllowed}
      style={{ left: drag.point.x + GHOST_OFFSET_PX, top: drag.point.y + GHOST_OFFSET_PX }}
    >
      {label}
    </div>
  );
}

/**
 * 树：只画看得见的行，上级文件夹贴在顶上；方向键、Home、End、翻页在行之间走；右键出行菜单，按住能拖到别的文件夹里。
 */
export function TreeList(props: TreeProps): ReactNode {
  const { model, state } = props;
  const text = useText(messages);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const viewport = useScrollViewport(scrollerRef);
  const range = rowsInView(state.rows.length, viewport);
  const sticky = stickyRows(state.rows, viewport.scrollTop);
  const typedTextRef = useRef<TypedText>({ typed: '', at: 0 });
  const [menu, setMenu] = useState<OpenRowMenu | null>(null);
  const { drag, ...dragHandlers } = useRowDrag(model, state, {
    scrollerRef,
    copyWord: text.copyWord,
  });
  useReveal(model, state, scrollerRef);
  useViewShortcuts(model, state, text.copyWord);
  const pageSize = Math.max(1, Math.floor(viewport.height / ROW_HEIGHT) - 1);
  const handlers: RowHandlers = { ...dragHandlers, openMenu: setMenu };
  const dropRange = dropRangeOf(state.rows, drag);
  return (
    <>
      <div className={styles.listArea}>
        <div
          ref={scrollerRef}
          role={TREE_ROLE}
          aria-label={text.treeLabel}
          aria-multiselectable
          tabIndex={0}
          className={joinClassNames(styles.scroller, subtleScrollbar)}
          data-drop-root={drag?.isAllowed === true && drag.targetIndex === NOT_FOUND}
          onKeyDown={(event) =>
            handleKey(event, { model, pageSize, typedText: typedTextRef.current })
          }
        >
          <StickyRows model={model} state={state} indexes={sticky} scrollerRef={scrollerRef} />
          <div className={styles.canvas} style={{ height: range.totalHeight }}>
            {indexesIn(range).map((index) => (
              <TreeRowView
                key={state.rows[index]?.key ?? index}
                model={model}
                state={state}
                index={index}
                handlers={handlers}
                dropRange={dropRange}
              />
            ))}
          </div>
        </div>
        {drag === null ? null : <DragGhost drag={drag} />}
      </div>
      {/* 菜单放在滚动区外面，不跟着行滚、不被滚动区裁掉 */}
      {menu === null ? null : (
        <RowMenu model={model} state={state} menu={menu} onClose={() => setMenu(null)} />
      )}
    </>
  );
}
