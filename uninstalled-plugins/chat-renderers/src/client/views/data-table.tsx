import { joinClassNames, subtleScrollbar, useText, type MarkdownTable } from '@openatelier/ui';
import { useMemo, useState, type ReactNode } from 'react';
import { messages } from '../../../i18n/messages.ts';
import {
  chartGroupsOf,
  isNumericColumn,
  nextSort,
  sortedRowIndexes,
  type TableSort,
  type TableText,
} from '../models/table-data.ts';
import { DataChart, type ChartShape } from './data-chart.tsx';
import styles from './data.module.css';
import { ViewSwitch } from './panel.tsx';

const PLAIN_BUTTON = 'button';
const SORT_MARKS = { ascending: ' ↑', descending: ' ↓' } as const;
const NOT_SORTED = 'none';

function SortableHead(props: {
  readonly table: MarkdownTable;
  readonly numericColumns: readonly boolean[];
  readonly sort: TableSort | null;
  readonly onSort: (column: number) => void;
}): ReactNode {
  const text = useText(messages);
  const { sort } = props;
  return (
    <thead>
      <tr>
        {props.table.head.map((cell, column) => {
          const direction = sort?.column === column ? sort.direction : null;
          return (
            <th
              key={column}
              className={joinClassNames(props.numericColumns[column] && styles.number)}
              aria-sort={direction ?? NOT_SORTED}
            >
              <button
                type={PLAIN_BUTTON}
                title={text.sortColumn}
                onClick={() => props.onSort(column)}
              >
                {cell.content}
                {direction === null ? null : <span aria-hidden>{SORT_MARKS[direction]}</span>}
              </button>
            </th>
          );
        })}
      </tr>
    </thead>
  );
}

function SortableTable(props: {
  readonly table: MarkdownTable;
  readonly tableText: TableText;
}): ReactNode {
  const { table, tableText } = props;
  const [sort, setSort] = useState<TableSort | null>(null);
  const numericColumns = useMemo(
    // 第一列是每一行的名字，「10 屏」这样的也靠左
    () => tableText.head.map((_name, column) => column > 0 && isNumericColumn(tableText, column)),
    [tableText],
  );
  return (
    <div className={joinClassNames(styles.scroll, subtleScrollbar)}>
      <table>
        <SortableHead
          table={table}
          numericColumns={numericColumns}
          sort={sort}
          onSort={(column) => setSort(nextSort(sort, column))}
        />
        <tbody>
          {sortedRowIndexes(tableText, sort).map((rowIndex) => (
            <tr key={rowIndex}>
              {table.rows[rowIndex]?.map((cell, column) => (
                <td
                  key={column}
                  className={joinClassNames(numericColumns[column] && styles.number)}
                >
                  {cell.content}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** 回复里的表格：点表头排序；第一列是名字、后面有整列数字的，右上角能切成折线、柱状。 */
export function DataTable(props: { readonly table: MarkdownTable }): ReactNode {
  const text = useText(messages);
  const { table } = props;
  const [view, setView] = useState<'table' | ChartShape>('table');
  const tableText = useMemo(
    (): TableText => ({
      head: table.head.map((cell) => cell.text),
      rows: table.rows.map((row) => row.map((cell) => cell.text)),
    }),
    [table],
  );
  const groups = useMemo(() => chartGroupsOf(tableText), [tableText]);
  const options = [
    { value: 'table', label: text.viewTable },
    { value: 'line', label: text.viewLine },
    { value: 'bar', label: text.viewBar },
  ] as const;
  const isChart = view !== 'table' && groups.length > 0;
  return (
    <div className={styles.data}>
      {groups.length === 0 ? null : (
        <div className={styles.views}>
          <ViewSwitch options={options} value={view} onChange={setView} />
        </div>
      )}
      {isChart ? (
        <DataChart shape={view} names={tableText.rows.map((row) => row[0] ?? '')} groups={groups} />
      ) : (
        <SortableTable table={table} tableText={tableText} />
      )}
    </div>
  );
}
