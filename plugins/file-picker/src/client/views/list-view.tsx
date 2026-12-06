// 列表（⌘2，默认）：名称、修改日期、大小、种类四列，点列头排序；文件夹前的三角就地展开；只画看得见的那几十行
import type { FsSort, PickMode } from '@openatelier/sdk';
import { joinClassNames, subtleScrollbar } from '@openatelier/ui';
import { useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { isFolder, type PickerRow } from '../models/picker-rows.ts';
import { LIST_ROW_HEIGHT, listRowsInView } from '../models/visible-range.ts';
import { EntryName, ReasonTag, rowStateClass } from './entry-parts.tsx';
import {
  entryLook,
  formatModified,
  formatSize,
  kindLabel,
  type TextContext,
} from './entry-text.ts';
import { EntryIcon, Glyph, GLYPH } from './picker-icons.tsx';
import {
  useRevealRow,
  useScrollViewport,
  useTextContext,
  type PickerViewProps,
} from './picker-hooks.ts';
import styles from './picker.module.css';

const OPTION_ROLE = 'option';
const LISTBOX_ROLE = 'listbox';
const BUTTON_TYPE = 'button';
const MULTIPLE_FILES: PickMode = 'files';
// 展开出来的每一层往里缩这么多
const INDENT_PX = 16;
const SORT_COLUMNS: readonly FsSort['by'][] = ['name', 'mtime', 'size', 'kind'];

/** 列表、图标、分栏里点一行、双击一行时做什么。 */
export interface RowActions {
  readonly click: (row: PickerRow, event: MouseEvent) => void;
  readonly open: (row: PickerRow) => void;
}

function columnLabel(by: FsSort['by'], text: TextContext['text']): string {
  const labels = {
    name: text.columnName,
    mtime: text.columnModified,
    size: text.columnSize,
    kind: text.columnKind,
  } as const;
  return labels[by];
}

/** 列头：点一列按它排，再点反过来；当前排序的那一列带方向箭头。 */
function ListHeader(props: PickerViewProps): ReactNode {
  const { model, state } = props;
  const { text } = useTextContext();
  const { order } = state;
  return (
    <div className={styles.listHeader}>
      {SORT_COLUMNS.map((by) => {
        const isCurrent = order.by === by;
        const nextDirection = isCurrent && order.dir === 'asc' ? 'desc' : 'asc';
        const ariaSort = order.dir === 'asc' ? 'ascending' : 'descending';
        return (
          <button
            key={by}
            type={BUTTON_TYPE}
            className={styles.listHeaderCell}
            aria-sort={isCurrent ? ariaSort : undefined}
            onClick={() => void model.dispatch('setOrder', { order: { by, dir: nextDirection } })}
          >
            {columnLabel(by, text)}
            {isCurrent ? <Glyph name={order.dir === 'asc' ? 'up' : 'down'} /> : null}
          </button>
        );
      })}
    </div>
  );
}

function Twisty(props: PickerViewProps & { readonly row: PickerRow }): ReactNode {
  const { model, state, row } = props;
  if (!isFolder(row.entry) || !row.entry.readable || !row.canClick) {
    return <span className={styles.twistySpace} />;
  }
  const isExpanded = state.expanded.includes(row.entry.path);
  return (
    <button
      type={BUTTON_TYPE}
      tabIndex={-1}
      className={styles.twisty}
      aria-expanded={isExpanded}
      onClick={(event) => {
        event.stopPropagation();
        void model.dispatch('setExpanded', { path: row.entry.path, isExpanded: !isExpanded });
      }}
    >
      <Glyph name={GLYPH.chevron} />
    </button>
  );
}

function ListRow(
  props: PickerViewProps & {
    readonly row: PickerRow;
    readonly index: number;
    readonly actions: RowActions;
    readonly now: number;
  },
): ReactNode {
  const { row, state, actions } = props;
  const context = useTextContext();
  const isSelected = state.selection.selected.has(row.entry.path);
  const look = entryLook(row.entry);
  return (
    <div
      role={OPTION_ROLE}
      aria-label={row.entry.name}
      aria-selected={isSelected}
      aria-disabled={!row.canClick}
      className={joinClassNames(styles.row, rowStateClass(row, isSelected))}
      style={{ top: props.index * LIST_ROW_HEIGHT }}
      onClick={(event) => actions.click(row, event)}
      onDoubleClick={() => actions.open(row)}
    >
      <span className={styles.name} style={{ paddingLeft: (row.depth ?? 0) * INDENT_PX }}>
        <Twisty model={props.model} state={state} row={row} />
        <EntryIcon entry={row.entry} look={look} />
        <EntryName name={row.entry.name} hit={row.hit} />
        <ReasonTag reason={row.disabledReason} />
      </span>
      <span className={styles.detail}>
        {formatModified(row.entry.mtime, { ...context, now: props.now })}
      </span>
      <span className={styles.detail}>{formatSize(row.entry, context)}</span>
      <span className={styles.detail}>{kindLabel(row.entry, context)}</span>
    </div>
  );
}

/** 新建文件夹那一行：选中的样子，文件夹图标后面是名字框。 */
function NewFolderRow(props: { readonly children: ReactNode }): ReactNode {
  return (
    <div className={joinClassNames(styles.row, styles.selected)} style={{ top: 0 }}>
      <span className={styles.name}>
        <span className={styles.twistySpace} />
        <span className={joinClassNames(styles.entryIcon, styles.lookDir)}>
          <Glyph name={GLYPH.folder} />
        </span>
        {props.children}
      </span>
    </div>
  );
}

/** 列表视图：列头和只画看得见的那几十行；焦点那一行不在视野里时滚进来。 */
export function ListView(
  props: PickerViewProps & { readonly actions: RowActions; readonly newFolder?: ReactNode },
): ReactNode {
  const { state } = props;
  // 新建文件夹时最前面多一行名字框，后面的行都往下挪一行
  const shift = props.newFolder === undefined ? 0 : 1;
  const { text } = useTextContext();
  const scrollerRef = useRef<HTMLDivElement>(null);
  const viewport = useScrollViewport(scrollerRef);
  const [now] = useState(() => Date.now());
  const focusIndex = state.rows.findIndex((row) => row.entry.path === state.selection.focus);
  useRevealRow(scrollerRef, { index: focusIndex + shift, height: LIST_ROW_HEIGHT });
  const range = listRowsInView(state.rows.length + shift, viewport);
  const first = Math.max(0, range.first - shift);
  return (
    <>
      <ListHeader model={props.model} state={state} />
      <div
        ref={scrollerRef}
        role={LISTBOX_ROLE}
        aria-label={text.items}
        aria-multiselectable={state.options.mode === MULTIPLE_FILES}
        className={joinClassNames(styles.scroller, subtleScrollbar)}
      >
        <div className={styles.canvas} style={{ height: range.totalHeight }}>
          {shift === 0 ? null : <NewFolderRow>{props.newFolder}</NewFolderRow>}
          {state.rows.slice(first, range.end - shift).map((row, offset) => (
            <ListRow
              key={row.entry.path}
              model={props.model}
              state={state}
              row={row}
              index={first + offset + shift}
              actions={props.actions}
              now={now}
            />
          ))}
        </div>
      </div>
    </>
  );
}
