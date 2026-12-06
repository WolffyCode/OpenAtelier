// 图标（⌘1）：排成格子，每格一个大图标、下面最多两行名字；只画看得见的那几十格，窗口变宽变窄时重算一行几格
import { formatMessage, type FsEntry, type PickMode } from '@openatelier/sdk';
import { joinClassNames, useDisplayText, subtleScrollbar } from '@openatelier/ui';
import { useEffect, useRef, type ReactNode } from 'react';
import type { PickerRow } from '../models/picker-rows.ts';
import { gridInView, TILE_HEIGHT, TILE_WIDTH } from '../models/visible-range.ts';
import { EntryName } from './entry-parts.tsx';
import { entryLook, kindLabel, type EntryLook } from './entry-text.ts';
import {
  useRevealRow,
  useScrollViewport,
  useTextContext,
  type PickerViewProps,
} from './picker-hooks.ts';
import { TileIcon } from './picker-icons.tsx';
import type { RowActions } from './list-view.tsx';
import styles from './picker.module.css';

const OPTION_ROLE = 'option';
const FOLDER_LOOK: EntryLook = 'dir';
// 名字框那一格画的大文件夹：还没建出来，没有路径，按读得了的普通文件夹画
const NEW_FOLDER_ENTRY: FsEntry = {
  name: '',
  path: '',
  kind: 'dir',
  hidden: false,
  readable: true,
};
const MULTIPLE_FILES: PickMode = 'files';
const LISTBOX_ROLE = 'listbox';
// 格子区左边留一点，跟效果稿一样
const GRID_INSET_PX = 6;

function Tile(
  props: PickerViewProps & {
    readonly row: PickerRow;
    readonly index: number;
    readonly columns: number;
    readonly actions: RowActions;
  },
): ReactNode {
  const { row, state, actions, columns } = props;
  const context = useTextContext();
  const display = useDisplayText();
  const isSelected = state.selection.selected.has(row.entry.path);
  const look = entryLook(row.entry);
  const left = GRID_INSET_PX + (props.index % columns) * TILE_WIDTH;
  const top = Math.floor(props.index / columns) * TILE_HEIGHT;
  return (
    <div
      role={OPTION_ROLE}
      aria-label={row.entry.name}
      aria-selected={isSelected}
      aria-disabled={!row.canClick}
      title={formatMessage(context.text.tileTitle, {
        name: row.entry.name,
        kind: kindLabel(row.entry, context),
      })}
      className={joinClassNames(
        styles.tile,
        isSelected && styles.tileSelected,
        !row.canClick && styles.tileUnclickable,
        row.entry.hidden && styles.hiddenEntry,
      )}
      style={{ left, top }}
      onClick={(event) => actions.click(row, event)}
      onDoubleClick={() => actions.open(row)}
    >
      <TileIcon entry={row.entry} look={look} />
      <EntryName name={row.entry.name} hit={row.hit} className={styles.tileName} />
      {row.disabledReason === undefined ? null : (
        <span className={styles.tileReason}>{display(row.disabledReason)}</span>
      )}
    </div>
  );
}

/** 新建文件夹那一格：选中的大文件夹，下面是名字框。 */
function NewFolderTile(props: { readonly children: ReactNode }): ReactNode {
  return (
    <div
      className={joinClassNames(styles.tile, styles.tileSelected)}
      style={{ left: GRID_INSET_PX, top: 0 }}
    >
      <TileIcon entry={NEW_FOLDER_ENTRY} look={FOLDER_LOOK} />
      {props.children}
    </div>
  );
}

/** 图标视图。一行几格交给 `onColumnsChange`：方向键 ↑↓ 一次走一行的格数。 */
export function IconsView(
  props: PickerViewProps & {
    readonly actions: RowActions;
    readonly onColumnsChange: (columns: number) => void;
    readonly newFolder?: ReactNode;
  },
): ReactNode {
  const { state, onColumnsChange } = props;
  // 新建文件夹时最前面多一格名字框，后面的格子都往后挪一格
  const shift = props.newFolder === undefined ? 0 : 1;
  const { text } = useTextContext();
  const scrollerRef = useRef<HTMLDivElement>(null);
  const viewport = useScrollViewport(scrollerRef);
  const grid = gridInView(state.rows.length + shift, {
    ...viewport,
    width: Math.max(0, viewport.width - GRID_INSET_PX),
  });
  useEffect(() => onColumnsChange(grid.columns), [grid.columns, onColumnsChange]);
  const focusIndex = state.rows.findIndex((row) => row.entry.path === state.selection.focus);
  const focusRow = focusIndex < 0 ? -1 : Math.floor((focusIndex + shift) / grid.columns);
  const first = Math.max(0, grid.firstItem - shift);
  useRevealRow(scrollerRef, { index: focusRow, height: TILE_HEIGHT });
  return (
    <div
      ref={scrollerRef}
      role={LISTBOX_ROLE}
      aria-label={text.items}
      aria-multiselectable={state.options.mode === MULTIPLE_FILES}
      className={joinClassNames(styles.scroller, subtleScrollbar)}
    >
      <div className={styles.canvas} style={{ height: grid.totalHeight }}>
        {shift === 0 ? null : <NewFolderTile>{props.newFolder}</NewFolderTile>}
        {state.rows.slice(first, grid.endItem - shift).map((row, offset) => (
          <Tile
            key={row.entry.path}
            model={props.model}
            state={state}
            row={row}
            index={first + offset + shift}
            columns={grid.columns}
            actions={props.actions}
          />
        ))}
      </div>
    </div>
  );
}
