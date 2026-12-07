// 列表（⌘2，默认）：名称、修改日期、大小、种类四列，点列头排序；文件夹前的三角就地展开；只画看得见的那几十行
import type { FsSort, PickMode } from '@openatelier/sdk';
import { joinClassNames, subtleScrollbar } from '@openatelier/ui';
import { useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { ICON_SIZE, type EntryImage } from '../models/entry-icons.ts';
import { isFolder, type PickerRow } from '../models/picker-rows.ts';
import { LIST_ROW_HEIGHT, listRowsInView } from '../models/visible-range.ts';
import { EntryName, markClass, ReasonTag, rowStateClass, type RowMarks } from './entry-parts.tsx';
import {
  entryLook,
  formatModified,
  formatSize,
  kindLabel,
  type TextContext,
} from './entry-text.ts';
import type { NameSlot } from './name-box.tsx';
import { EntryIcon, Glyph, GLYPH } from './picker-icons.tsx';
import {
  useRevealRow,
  useShownIcons,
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

/** 列表、图标、分栏里点一行、双击一行、右键点一行（`point` 是鼠标在屏幕上的位置）时做什么。 */
export interface RowActions {
  readonly click: (row: PickerRow, event: MouseEvent) => void;
  readonly open: (row: PickerRow) => void;
  readonly menu: (row: PickerRow, point: { readonly x: number; readonly y: number }) => void;
}

/** 三种看法画每一项时共用的：行上的记号，和名字框画在哪（没在起名字时没有）。 */
export interface RowExtras {
  readonly marks: RowMarks;
  readonly nameSlot?: NameSlot | undefined;
}

/** 右键点一项：不出浏览器的菜单，也不算点在空白处。 */
export function rowMenuHandler(
  open: (point: { readonly x: number; readonly y: number }) => void,
): (event: MouseEvent) => void {
  return (event) => {
    event.preventDefault();
    event.stopPropagation();
    open({ x: event.clientX, y: event.clientY });
  };
}

/** 这一项的名字现在是不是换成了名字框：是的话给出那个框。 */
export function renameInputOf(nameSlot: NameSlot | undefined, path: string): ReactNode {
  return nameSlot?.kind === 'rename' && nameSlot.path === path ? nameSlot.input : undefined;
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
    readonly extras: RowExtras;
    readonly now: number;
    readonly image: EntryImage;
  },
): ReactNode {
  const { row, state, actions, extras } = props;
  const context = useTextContext();
  const isSelected = state.selection.selected.has(row.entry.path);
  const look = entryLook(row.entry);
  const renameInput = renameInputOf(extras.nameSlot, row.entry.path);
  return (
    <div
      role={OPTION_ROLE}
      aria-label={row.entry.name}
      aria-selected={isSelected}
      aria-disabled={!row.canClick}
      className={joinClassNames(
        styles.row,
        rowStateClass(row, isSelected),
        markClass(row.entry.path, extras.marks),
      )}
      style={{ top: props.index * LIST_ROW_HEIGHT }}
      onClick={(event) => actions.click(row, event)}
      onDoubleClick={() => actions.open(row)}
      onContextMenu={rowMenuHandler((point) => actions.menu(row, point))}
    >
      <span className={styles.name} style={{ paddingLeft: (row.depth ?? 0) * INDENT_PX }}>
        <Twisty model={props.model} state={state} row={row} />
        <EntryIcon entry={row.entry} look={look} image={props.image} />
        {renameInput ?? <EntryName name={row.entry.name} hit={row.hit} />}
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

/** 新建的那一行：选中的样子，图标后面是名字框。 */
function DraftRow(props: {
  readonly draft: Extract<NameSlot, { readonly kind: 'draft' }>;
}): ReactNode {
  const { entry, input } = props.draft;
  return (
    <div className={joinClassNames(styles.row, styles.selected)} style={{ top: 0 }}>
      <span className={styles.name}>
        <span className={styles.twistySpace} />
        <EntryIcon entry={entry} look={entryLook(entry)} />
        {input}
      </span>
    </div>
  );
}

/** 列表视图：列头和只画看得见的那几十行；焦点那一行不在视野里时滚进来。 */
export function ListView(
  props: PickerViewProps & { readonly actions: RowActions; readonly extras: RowExtras },
): ReactNode {
  const { state } = props;
  const { nameSlot } = props.extras;
  const draft = nameSlot?.kind === 'draft' ? nameSlot : undefined;
  // 新建时最前面多一行名字框，后面的行都往下挪一行
  const shift = draft === undefined ? 0 : 1;
  const { text } = useTextContext();
  const scrollerRef = useRef<HTMLDivElement>(null);
  const viewport = useScrollViewport(scrollerRef);
  const [now] = useState(() => Date.now());
  const focusIndex = state.rows.findIndex((row) => row.entry.path === state.selection.focus);
  useRevealRow(scrollerRef, { index: focusIndex + shift, height: LIST_ROW_HEIGHT });
  const range = listRowsInView(state.rows.length + shift, viewport);
  const first = Math.max(0, range.first - shift);
  const shownRows = state.rows.slice(first, range.end - shift);
  const iconFor = useShownIcons(
    { model: props.model, state, size: ICON_SIZE.small },
    shownRows.map((row) => row.entry.path),
  );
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
          {draft === undefined ? null : <DraftRow draft={draft} />}
          {shownRows.map((row, offset) => (
            <ListRow
              key={row.entry.path}
              model={props.model}
              state={state}
              row={row}
              index={first + offset + shift}
              actions={props.actions}
              extras={props.extras}
              now={now}
              image={iconFor(row.entry.path)}
            />
          ))}
        </div>
      </div>
    </>
  );
}
