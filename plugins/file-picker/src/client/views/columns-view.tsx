// 分栏（⌘3）：从上一级开始一列一列往右，选中文件夹就多一列看它里面，最右边是选中项的预览；每一列只画看得见的行
import { formatMessage } from '@openatelier/sdk';
import { joinClassNames, subtleScrollbar } from '@openatelier/ui';
import { useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { ICON_SIZE, type EntryImage } from '../models/entry-icons.ts';
import type { PickerColumn } from '../models/picker-columns.ts';
import { isFolder, type PickerRow } from '../models/picker-rows.ts';
import { LIST_ROW_HEIGHT, listRowsInView } from '../models/visible-range.ts';
import { EntryName, markClass, ReasonTag, rowStateClass, type RowMarks } from './entry-parts.tsx';
import { entryLook, formatCount, formatModified, formatSize, kindLabel } from './entry-text.ts';
import {
  usePathDisplay,
  useRevealRow,
  useScrollViewport,
  useShownIcons,
  useTextContext,
  type PickerViewProps,
} from './picker-hooks.ts';
import { EntryIcon, Glyph, GLYPH, PreviewIcon } from './picker-icons.tsx';
import { rowMenuHandler, type RowActions } from './list-view.tsx';
import styles from './picker.module.css';

const OPTION_ROLE = 'option';
const LISTBOX_ROLE = 'listbox';
const GROUP_ROLE = 'group';

interface ColumnProps extends PickerViewProps {
  readonly column: PickerColumn;
  readonly actions: RowActions;
  readonly marks: RowMarks;
}

/**
 * 点分栏里的一项：当前目录那一列照常选中；别的列换到那一列的目录、选中它；点不中的照常给提示。右键点别的列里的一项也先换到
 * 那一列（菜单里的事都是对当前目录里的项做的）。
 */
function useColumnClicks(props: ColumnProps) {
  const { model, state, column, actions } = props;
  const isCurrent = column.path === state.listing.path;
  const click = (row: PickerRow, event: MouseEvent): void => {
    if (isCurrent || !row.canClick) {
      actions.click(row, event);
      return;
    }
    void model.dispatch('enter', { path: column.path, select: row.entry.path });
  };
  const open = (row: PickerRow): void => {
    if (isCurrent || !isFolder(row.entry) || !row.entry.readable) {
      actions.open(row);
      return;
    }
    void model.dispatch('enter', { path: row.entry.path });
  };
  const menu: RowActions['menu'] = (row, point) => {
    if (isCurrent) {
      actions.menu(row, point);
      return;
    }
    const select = row.canClick ? { select: row.entry.path } : {};
    void model
      .dispatch('enter', { path: column.path, ...select })
      .then(() => actions.menu(row, point));
  };
  return { click, open, menu, isCurrent };
}

function ColumnRow(
  props: ColumnProps & {
    readonly row: PickerRow;
    readonly index: number;
    readonly clicks: ReturnType<typeof useColumnClicks>;
    readonly image: EntryImage;
  },
): ReactNode {
  const { row, state, column, clicks } = props;
  const isSelected = clicks.isCurrent && state.selection.selected.has(row.entry.path);
  const isChosen = !clicks.isCurrent && column.chosen === row.entry.path;
  const canOpen = isFolder(row.entry) && row.entry.readable;
  return (
    <div
      role={OPTION_ROLE}
      aria-label={row.entry.name}
      aria-selected={isSelected || isChosen}
      aria-disabled={!row.canClick}
      className={joinClassNames(
        styles.columnRow,
        rowStateClass(row, isSelected),
        isChosen && styles.chosen,
        markClass(row.entry.path, props.marks),
      )}
      style={{ top: props.index * LIST_ROW_HEIGHT }}
      onClick={(event) => clicks.click(row, event)}
      onDoubleClick={() => clicks.open(row)}
      onContextMenu={rowMenuHandler((point) => clicks.menu(row, point))}
    >
      <EntryIcon entry={row.entry} look={entryLook(row.entry)} image={props.image} />
      <EntryName name={row.entry.name} hit={row.hit} />
      <ReasonTag reason={row.disabledReason} />
      {canOpen ? <Glyph name={GLYPH.chevron} className={styles.chevron} /> : null}
    </div>
  );
}

function ColumnNote(props: { readonly column: PickerColumn }): ReactNode {
  const { text } = useTextContext();
  const { column } = props;
  if (column.status === 'failed') {
    return <div className={styles.columnNote}>{text.columnUnreadable}</div>;
  }
  if (column.status !== 'complete' || column.rows.length > 0) {
    return null;
  }
  return <div className={styles.columnNote}>{text.empty}</div>;
}

function Column(props: ColumnProps): ReactNode {
  const { column, state } = props;
  const scrollerRef = useRef<HTMLDivElement>(null);
  const viewport = useScrollViewport(scrollerRef);
  const clicks = useColumnClicks(props);
  const marked = clicks.isCurrent ? state.selection.focus : column.chosen;
  const markedIndex = column.rows.findIndex((row) => row.entry.path === marked);
  useRevealRow(scrollerRef, { index: markedIndex, height: LIST_ROW_HEIGHT });
  const range = listRowsInView(column.rows.length, viewport);
  const shownRows = column.rows.slice(range.first, range.end);
  const iconFor = useShownIcons(
    { model: props.model, state, size: ICON_SIZE.small },
    shownRows.map((row) => row.entry.path),
  );
  return (
    <div
      ref={scrollerRef}
      role={LISTBOX_ROLE}
      aria-label={column.path}
      className={joinClassNames(styles.column, subtleScrollbar)}
    >
      <ColumnNote column={column} />
      <div className={styles.canvas} style={{ height: range.totalHeight }}>
        {shownRows.map((row, offset) => (
          <ColumnRow
            key={row.entry.path}
            {...props}
            row={row}
            index={range.first + offset}
            clicks={clicks}
            image={iconFor(row.entry.path)}
          />
        ))}
      </div>
    </div>
  );
}

/** 选中项的预览：图标、名字、种类和几项或多大、修改时间、位置。V1 不读文件内容。 */
function Preview(props: PickerViewProps): ReactNode {
  const { state } = props;
  const context = useTextContext();
  const display = usePathDisplay(state);
  const [now] = useState(() => Date.now());
  const row = state.rows.find((each) => each.entry.path === state.selection.focus);
  const isPreviewing = row !== undefined && state.selection.selected.size === 1;
  const iconFor = useShownIcons(
    { model: props.model, state, size: ICON_SIZE.large },
    isPreviewing ? [row.entry.path] : [],
  );
  if (!isPreviewing) {
    return null;
  }
  const { entry } = row;
  const childColumn = state.columns.at(-1);
  const isCounted = childColumn?.path === entry.path && childColumn.status === 'complete';
  const count = isCounted
    ? formatMessage(context.text.itemCount, {
        count: formatCount(childColumn.rows.length, context.locale),
      })
    : context.text.noSize;
  const detail = isFolder(entry) ? count : formatSize(entry, context);
  return (
    <div className={styles.preview}>
      <PreviewIcon look={entryLook(entry)} image={iconFor(entry.path)} />
      <div className={styles.previewName}>{entry.name}</div>
      <div>
        {formatMessage(context.text.previewSummary, { kind: kindLabel(entry, context), detail })}
      </div>
      <table className={styles.previewTable}>
        <tbody>
          <tr>
            <th>{context.text.previewModified}</th>
            <td>{formatModified(entry.mtime, { ...context, now })}</td>
          </tr>
          <tr>
            <th>{context.text.previewLocation}</th>
            <td>{display(entry.path)}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

/** 分栏视图：每一列、最右边的预览；列变了（往深处走、换了选中的文件夹）时把最右边滚进视野。 */
export function ColumnsView(
  props: PickerViewProps & { readonly actions: RowActions; readonly marks: RowMarks },
): ReactNode {
  const { state } = props;
  const { text } = useTextContext();
  const stripRef = useRef<HTMLDivElement>(null);
  const columnKey = state.columns.map((column) => column.path).join('\n');
  useLayoutEffect(() => {
    const strip = stripRef.current;
    if (strip !== null && columnKey !== '') {
      strip.scrollLeft = strip.scrollWidth;
    }
  }, [columnKey]);
  return (
    <div
      ref={stripRef}
      role={GROUP_ROLE}
      aria-label={text.items}
      className={joinClassNames(styles.columns, subtleScrollbar)}
    >
      {state.columns.map((column) => (
        <Column key={column.path} {...props} column={column} />
      ))}
      <Preview model={props.model} state={state} />
    </div>
  );
}
