// 树的行：只画看得见的那几十行；滚动时上级文件夹贴在顶上；方向键在行之间走
import type { ModelHandleOf } from '@openatelier/sdk';
import { Icon, joinClassNames, subtleScrollbar, useScrollViewport, useText } from '@openatelier/ui';
import { useRef, type KeyboardEvent, type MouseEvent, type ReactNode, type RefObject } from 'react';
import { messages } from '../../../i18n/messages.ts';
import type { FileTreeModel } from '../models/tree.ts';
import { ROW_KEYS } from '../models/tree-keys.ts';
import type { EntryRow, TreeRow } from '../models/tree-rows.ts';
import type { FileTreeState } from '../models/tree-state.ts';
import { ROW_HEIGHT, rowsInView, scrollTopToReveal, stickyRows } from '../models/visible-range.ts';
import { FileIcon } from './file-icon.tsx';
import { failureText } from './failure-text.ts';
import styles from './files.module.css';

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

// 键盘走到的那一行滚进视野（让出贴在顶上的那几层）；点出来的本来就看得见，盘上变了也不追着滚
function revealFocus(model: FileTreeHandle, scroller: HTMLElement | null): void {
  const state = model.getState();
  const { focus } = state.selection;
  const index = focus === null ? NOT_FOUND : state.rows.findIndex((row) => row.key === focus);
  if (scroller === null || index === NOT_FOUND) {
    return;
  }
  const stickyCount = stickyRows(state.rows, scroller.scrollTop).length;
  const viewport = { scrollTop: scroller.scrollTop, height: scroller.clientHeight, stickyCount };
  scroller.scrollTop = scrollTopToReveal(index, viewport);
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

function RowContent(props: { readonly row: TreeRow }): ReactNode {
  const text = useText(messages);
  const { row } = props;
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
  return (
    <>
      <Twisty row={row} />
      <FileIcon name={row.entry.name} isFolder={row.isFolder} isExpanded={row.isExpanded} />
      <span className={styles.name}>{row.entry.name}</span>
    </>
  );
}

function isSelectedAt(state: FileTreeState, index: number): boolean {
  const row = state.rows[index];
  return row !== undefined && state.selection.selected.has(row.key);
}

function clickHandler(model: FileTreeHandle, row: TreeRow): (event: MouseEvent) => void {
  return (event) => {
    if (row.kind !== 'entry') {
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

function TreeRowView(props: TreeProps & { readonly index: number }): ReactNode {
  const { model, state, index } = props;
  const row = state.rows[index];
  if (row === undefined) {
    return null;
  }
  const isSelected = isSelectedAt(state, index);
  const isCursor = state.selection.focus === row.key && !isSelected;
  return (
    <div
      role={ITEM_ROLE}
      className={styles.row}
      style={{ top: index * ROW_HEIGHT, paddingLeft: ROW_INSET_PX + row.depth * INDENT_PX }}
      aria-level={row.depth + 1}
      aria-selected={isSelected}
      aria-expanded={row.kind === 'entry' && row.isFolder ? row.isExpanded : undefined}
      data-selected={isSelected}
      data-join-previous={isSelected && isSelectedAt(state, index - 1)}
      data-join-next={isSelected && isSelectedAt(state, index + 1)}
      data-cursor={isCursor}
      data-path={row.kind === 'entry' ? row.key : undefined}
      // ⇧ 点连选时浏览器会顺手选中一段文字，按下时拦掉
      onMouseDown={(event) => event.shiftKey && event.preventDefault()}
      onClick={clickHandler(model, row)}
    >
      <Guides depth={row.depth} />
      <RowContent row={row} />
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
};

function handleKey(
  event: KeyboardEvent,
  target: {
    readonly model: FileTreeHandle;
    readonly scroller: HTMLElement | null;
    readonly pageSize: number;
  },
): void {
  const hasCommandModifier = event.metaKey || event.ctrlKey || event.altKey;
  const action = KEY_ACTIONS[event.key];
  if (action === undefined || hasCommandModifier) {
    return;
  }
  event.preventDefault();
  const { model, scroller, pageSize } = target;
  void action(model, event.shiftKey, pageSize).then(() => revealFocus(model, scroller));
}

/** 树：只画看得见的行，上级文件夹贴在顶上；方向键、Home、End、翻页在行之间走。 */
export function TreeList(props: TreeProps): ReactNode {
  const { model, state } = props;
  const text = useText(messages);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const viewport = useScrollViewport(scrollerRef);
  const range = rowsInView(state.rows.length, viewport);
  const sticky = stickyRows(state.rows, viewport.scrollTop);
  const pageSize = Math.max(1, Math.floor(viewport.height / ROW_HEIGHT) - 1);
  const indexes = Array.from(
    { length: range.end - range.first },
    (_unused, offset) => range.first + offset,
  );
  return (
    <div
      ref={scrollerRef}
      role={TREE_ROLE}
      aria-label={text.treeLabel}
      aria-multiselectable
      tabIndex={0}
      className={joinClassNames(styles.scroller, subtleScrollbar)}
      onKeyDown={(event) => handleKey(event, { model, scroller: scrollerRef.current, pageSize })}
    >
      <StickyRows model={model} state={state} indexes={sticky} scrollerRef={scrollerRef} />
      <div className={styles.canvas} style={{ height: range.totalHeight }}>
        {indexes.map((index) => (
          <TreeRowView
            key={state.rows[index]?.key ?? index}
            model={model}
            state={state}
            index={index}
          />
        ))}
      </div>
    </div>
  );
}
