// 图标（⌘1）：排成格子，每格一个大图标、下面最多两行名字；只画看得见的那几十格，窗口变宽变窄时重算一行几格
import { formatMessage, type PickMode } from '@openatelier/sdk';
import {
  joinClassNames,
  subtleScrollbar,
  useDisplayText,
  useScrollViewport,
} from '@openatelier/ui';
import { useEffect, useRef, type ReactNode } from 'react';
import { ICON_SIZE, type EntryImage } from '../models/entry-icons.ts';
import type { PickerRow } from '../models/picker-rows.ts';
import { gridInView, TILE_HEIGHT, TILE_WIDTH } from '../models/visible-range.ts';
import { EntryName, markClass } from './entry-parts.tsx';
import { entryLook, kindLabel } from './entry-text.ts';
import type { NameSlot } from './name-box.tsx';
import {
  useRevealRow,
  useShownIcons,
  useTextContext,
  type PickerViewProps,
} from './picker-hooks.ts';
import { TileIcon } from './picker-icons.tsx';
import { renameInputOf, rowMenuHandler, type RowActions, type RowExtras } from './list-view.tsx';
import styles from './picker.module.css';

const OPTION_ROLE = 'option';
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
    readonly extras: RowExtras;
    readonly image: EntryImage;
  },
): ReactNode {
  const { row, state, actions, columns, extras } = props;
  const renameInput = renameInputOf(extras.nameSlot, row.entry.path);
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
        markClass(row.entry.path, extras.marks),
      )}
      style={{ left, top }}
      onClick={(event) => actions.click(row, event)}
      onDoubleClick={() => actions.open(row)}
      onContextMenu={rowMenuHandler((point) => actions.menu(row, point))}
    >
      <TileIcon entry={row.entry} look={look} image={props.image} />
      {renameInput ?? <EntryName name={row.entry.name} hit={row.hit} className={styles.tileName} />}
      {row.disabledReason === undefined ? null : (
        <span className={styles.tileReason}>{display(row.disabledReason)}</span>
      )}
    </div>
  );
}

/** 新建的那一格：选中的大图标，下面是名字框。 */
function DraftTile(props: {
  readonly draft: Extract<NameSlot, { readonly kind: 'draft' }>;
}): ReactNode {
  const { entry, input } = props.draft;
  return (
    <div
      className={joinClassNames(styles.tile, styles.tileSelected)}
      style={{ left: GRID_INSET_PX, top: 0 }}
    >
      <TileIcon entry={entry} look={entryLook(entry)} />
      {input}
    </div>
  );
}

/** 图标视图。一行几格交给 `onColumnsChange`：方向键 ↑↓ 一次走一行的格数。 */
export function IconsView(
  props: PickerViewProps & {
    readonly actions: RowActions;
    readonly onColumnsChange: (columns: number) => void;
    readonly extras: RowExtras;
  },
): ReactNode {
  const { state, onColumnsChange } = props;
  const { nameSlot } = props.extras;
  const draft = nameSlot?.kind === 'draft' ? nameSlot : undefined;
  // 新建时最前面多一格名字框，后面的格子都往后挪一格
  const shift = draft === undefined ? 0 : 1;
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
  const shownRows = state.rows.slice(first, grid.endItem - shift);
  const iconFor = useShownIcons(
    { model: props.model, state, size: ICON_SIZE.large },
    shownRows.map((row) => row.entry.path),
  );
  return (
    <div
      ref={scrollerRef}
      role={LISTBOX_ROLE}
      aria-label={text.items}
      aria-multiselectable={state.options.mode === MULTIPLE_FILES}
      className={joinClassNames(styles.scroller, subtleScrollbar)}
    >
      <div className={styles.canvas} style={{ height: grid.totalHeight }}>
        {draft === undefined ? null : <DraftTile draft={draft} />}
        {shownRows.map((row, offset) => (
          <Tile
            key={row.entry.path}
            model={props.model}
            state={state}
            row={row}
            index={first + offset + shift}
            columns={grid.columns}
            actions={props.actions}
            extras={props.extras}
            image={iconFor(row.entry.path)}
          />
        ))}
      </div>
    </div>
  );
}
