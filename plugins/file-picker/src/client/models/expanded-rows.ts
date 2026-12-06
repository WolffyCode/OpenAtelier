// 列表里就地展开文件夹（照访达的列表视图）：不进去，把里面的项接在它后面、缩进一层；里面又展开的接着往下
import type { PickerRow } from './picker-rows.ts';

/** 哪些文件夹展开着，以及读到的它们里面的行（还没读到时是 `undefined`）。 */
export interface Expansion {
  readonly expanded: ReadonlySet<string>;
  readonly childRowsOf: (path: string) => readonly PickerRow[] | undefined;
}

function appendLevel(rows: readonly PickerRow[], expansion: Expansion, depth: number): PickerRow[] {
  const result: PickerRow[] = [];
  for (const row of rows) {
    result.push(row);
    const children = expansion.expanded.has(row.entry.path)
      ? expansion.childRowsOf(row.entry.path)
      : undefined;
    if (children === undefined) {
      continue;
    }
    const nested = children.map((child) => ({
      ...child,
      depth: depth + 1,
      container: row.entry.path,
    }));
    result.push(...appendLevel(nested, expansion, depth + 1));
  }
  return result;
}

/** 当前目录这一层的行，展开着的文件夹后面接上它里面的行。 */
export function withExpandedRows(rows: readonly PickerRow[], expansion: Expansion): PickerRow[] {
  return appendLevel(rows, expansion, 0);
}

/** 显示着的、在 `path` 这个文件夹里面（任意深）的那些行的路径：收起它时一起收起里面展开着的。 */
export function pathsInside(rows: readonly PickerRow[], path: string): string[] {
  const index = rows.findIndex((row) => row.entry.path === path);
  const depth = rows[index]?.depth ?? 0;
  const inside: string[] = [];
  for (const row of rows.slice(index + 1)) {
    if ((row.depth ?? 0) <= depth) {
      break;
    }
    inside.push(row.entry.path);
  }
  return index < 0 ? [] : inside;
}
