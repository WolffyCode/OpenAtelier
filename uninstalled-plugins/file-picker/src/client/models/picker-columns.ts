// 分栏视图（照访达）：从第一列（0028 的 columnRoot）到当前目录一列一列往右，当前目录里选中文件夹时再多一列看它里面
import type { FsEntry } from '@openatelier/sdk';
import { columnRoot } from './column-root.ts';
import type { Listing } from './picker-loader.ts';
import type { PickerRow } from './picker-rows.ts';
import type { SideListingMap } from './side-listings.ts';

/** 分栏里的一列：哪个目录、读到哪了、它的行，以及这一列里通向右边那一列的项（当前目录那一列看选中，是 `null`）。 */
export interface PickerColumn {
  readonly path: string;
  readonly status: Listing['status'];
  readonly failure: Listing['failure'];
  readonly rows: readonly PickerRow[];
  readonly chosen: string | null;
}

/** 算分栏要用到的：当前目录和它的行、第一列、选中的文件夹、读到的别的目录，以及怎么把一个目录的内容排成行。 */
export interface ColumnsInput {
  readonly listing: Listing;
  readonly currentRows: readonly PickerRow[];
  readonly root: string | null;
  readonly chosenFolder: string | null;
  readonly side: SideListingMap;
  readonly rowsOf: (entries: readonly FsEntry[]) => readonly PickerRow[];
}

/** 分栏从哪一级开始排第一列：当前目录的第一页到了（知道它的每一级）才定，没到时沿用原来的。 */
export function nextColumnRoot(previous: string | null, listing: Listing): string | null {
  if (listing.segments.length === 0) {
    return previous;
  }
  return columnRoot(
    previous ?? undefined,
    listing.segments.map((segment) => segment.path),
  );
}

/** 当前目录左边那几列的目录：从第一列到当前目录的上一级。 */
export function ancestorPaths(root: string | null, listing: Listing): string[] {
  const paths = listing.segments.map((segment) => segment.path);
  const start = root === null ? -1 : paths.indexOf(root);
  return start < 0 ? [] : paths.slice(start, -1);
}

function sideColumn(path: string, input: ColumnsInput, chosen: string | null): PickerColumn {
  const listing = input.side[path];
  return {
    path,
    status: listing?.status ?? 'loading',
    failure: listing?.failure ?? null,
    rows: listing === undefined ? [] : input.rowsOf(listing.entries),
    chosen,
  };
}

/** 分栏的每一列，从左到右。当前目录还没定下来时没有列。 */
export function pickerColumns(input: ColumnsInput): PickerColumn[] {
  const { listing } = input;
  if (listing.path === null) {
    return [];
  }
  const current = listing.path;
  const ancestors = ancestorPaths(input.root, listing);
  const columns = ancestors.map((path, index) =>
    sideColumn(path, input, ancestors[index + 1] ?? current),
  );
  columns.push({
    path: current,
    status: listing.status,
    failure: listing.failure,
    rows: input.currentRows,
    chosen: null,
  });
  if (input.chosenFolder !== null) {
    columns.push(sideColumn(input.chosenFolder, input, null));
  }
  return columns;
}
