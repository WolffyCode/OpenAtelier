import { joinClassNames } from '@openatelier/ui';
import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import {
  chartLayoutOf,
  nearestRow,
  spreadLabels,
  type ChartFrame,
  type ChartLayout,
} from '../models/chart-layout.ts';
import type { ChartGroup, ChartSeries } from '../models/table-data.ts';
import styles from './data.module.css';
import { PanelButton } from './panel.tsx';

/** 图的样子：折线看走势，柱状比大小。 */
export type ChartShape = 'line' | 'bar';

// 六种颜色按固定的先后用；在 #262a31 的底上过了明度、色弱和对比度检查
const SERIES_COLORS = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23'];
const HEIGHT = 216;
const TOP = 14;
const BOTTOM = 26;
const AXIS_WIDTH = 46;
const RIGHT_EDGE = 12;
const LINE_LABEL_WIDTH = 96;
const LABEL_LENGTH = 9;
const LABEL_GAP = 14;
const LABEL_OFFSET = 10;
const TEXT_DROP = 4;
const AXIS_LABEL_LIFT = 8;
const MAX_DIRECT_LABELS = 4;
const DOT_RADIUS = 4;
const FALLBACK_WIDTH = 600;
const TOOLTIP_GAP = 12;
const HALF = 0.5;
const END = 'end';
const MIDDLE = 'middle';

function colorOf(seriesIndex: number): string {
  return SERIES_COLORS[seriesIndex] ?? '#8b95a3';
}

function shorten(text: string): string {
  return text.length > LABEL_LENGTH ? `${text.slice(0, LABEL_LENGTH - 1)}…` : text;
}

function amountText(value: number | undefined, unit: string): string {
  const number = (value ?? 0).toLocaleString('en-US');
  return unit === '' || unit === '%' ? number + unit : `${number} ${unit}`;
}

/** 跟着容器变的宽度。 */
function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(FALLBACK_WIDTH);
  useEffect(() => {
    const box = ref.current;
    if (box === null) {
      return undefined;
    }
    const observer = new ResizeObserver(() => setWidth(box.clientWidth));
    observer.observe(box);
    return () => observer.disconnect();
  }, []);
  return { ref, width };
}

function Axes(props: {
  readonly layout: ChartLayout;
  readonly frame: ChartFrame;
  readonly names: readonly string[];
}): ReactNode {
  const { layout, frame, names } = props;
  return (
    <>
      {layout.ticks.map((tick) => (
        <g key={tick.value}>
          <line
            className={joinClassNames(styles.grid, tick.value === 0 && styles.zero)}
            x1={frame.left}
            x2={frame.width - frame.right}
            y1={tick.y}
            y2={tick.y}
          />
          <text x={frame.left - AXIS_LABEL_LIFT} y={tick.y + TEXT_DROP} textAnchor={END}>
            {tick.value.toLocaleString('en-US')}
          </text>
        </g>
      ))}
      {layout.labelledRows.map((row) => (
        <text
          key={row}
          x={layout.columns[row]}
          y={frame.height - AXIS_LABEL_LIFT}
          textAnchor={MIDDLE}
        >
          {shorten(names[row] ?? '')}
        </text>
      ))}
    </>
  );
}

// 折线：末端一个点，四条以内在右边直接写名字
function Lines(props: {
  readonly layout: ChartLayout;
  readonly frame: ChartFrame;
  readonly series: readonly ChartSeries[];
}): ReactNode {
  const { layout, frame, series } = props;
  const endX = layout.columns.at(-1) ?? 0;
  const ends = layout.lines.map((line) => line.ys.at(-1) ?? 0);
  const labelYs = spreadLabels(ends, LABEL_GAP, frame.height - frame.bottom);
  return layout.lines.map((line, index) => (
    <g key={index}>
      <path className={styles.line} stroke={colorOf(index)} d={line.path} />
      <circle
        className={styles.dot}
        cx={endX}
        cy={ends[index]}
        r={DOT_RADIUS}
        fill={colorOf(index)}
      />
      {series.length > MAX_DIRECT_LABELS ? null : (
        <text
          className={styles.lineLabel}
          x={endX + LABEL_OFFSET}
          y={(labelYs[index] ?? 0) + TEXT_DROP}
        >
          {shorten(series[index]?.name ?? '')}
        </text>
      )}
    </g>
  ));
}

function Tooltip(props: {
  readonly group: ChartGroup;
  readonly name: string;
  readonly row: number;
  readonly x: number;
  readonly width: number;
}): ReactNode {
  const { group, row, x, width } = props;
  const isOnRight = x > width * HALF;
  const place = isOnRight ? { right: width - x + TOOLTIP_GAP } : { left: x + TOOLTIP_GAP };
  return (
    <div className={styles.tooltip} style={place}>
      <div className={styles.tooltipName}>{props.name}</div>
      {group.series.map((series, index) => (
        <div key={index} className={styles.tooltipRow}>
          <i style={{ background: colorOf(index) }} />
          {series.name}
          <b>{amountText(series.values[row], group.unit)}</b>
        </div>
      ))}
    </div>
  );
}

// 柱子：鼠标停在一行上时别的行变淡
function Bars(props: {
  readonly layout: ChartLayout;
  readonly hoveredRow: number | null;
}): ReactNode {
  const { layout, hoveredRow } = props;
  return layout.bars.map((bar) => (
    <path
      key={[bar.seriesIndex, bar.rowIndex].join()}
      className={joinClassNames(
        hoveredRow !== null && hoveredRow !== bar.rowIndex && styles.dimmed,
      )}
      fill={colorOf(bar.seriesIndex)}
      d={bar.path}
    />
  ));
}

function frameOf(width: number, hasLineLabels: boolean): ChartFrame {
  const right = hasLineLabels ? LINE_LABEL_WIDTH : RIGHT_EDGE;
  return { width, height: HEIGHT, left: AXIS_WIDTH, right, top: TOP, bottom: BOTTOM };
}

function Plot(props: {
  readonly shape: ChartShape;
  readonly names: readonly string[];
  readonly group: ChartGroup;
}): ReactNode {
  const { shape, names, group } = props;
  const { ref, width } = useWidth();
  const [hoveredRow, setHoveredRow] = useState<number | null>(null);
  const isLine = shape === 'line';
  const frame = frameOf(width, isLine && group.series.length <= MAX_DIRECT_LABELS);
  const layout = chartLayoutOf(group, names.length, frame);
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const { left } = event.currentTarget.getBoundingClientRect();
    setHoveredRow(nearestRow(layout.columns, event.clientX - left));
  };
  const x = hoveredRow === null ? undefined : layout.columns[hoveredRow];
  return (
    <div
      ref={ref}
      className={styles.plot}
      onPointerMove={onPointerMove}
      onPointerLeave={() => setHoveredRow(null)}
    >
      <svg width={width} height={HEIGHT} aria-hidden>
        <Axes layout={layout} frame={frame} names={names} />
        {x === undefined ? null : (
          <line className={styles.cursor} x1={x} x2={x} y1={TOP} y2={HEIGHT - BOTTOM} />
        )}
        {isLine ? (
          <Lines layout={layout} frame={frame} series={group.series} />
        ) : (
          <Bars layout={layout} hoveredRow={hoveredRow} />
        )}
      </svg>
      {hoveredRow === null || x === undefined ? null : (
        <Tooltip
          group={group}
          name={names[hoveredRow] ?? ''}
          row={hoveredRow}
          x={x}
          width={width}
        />
      )}
    </div>
  );
}

/** 表格画成的图：单位不同的列不放在一根轴上，上面点一下换一组；两个以上系列有图例，鼠标移上去看那一行的数值。 */
export function DataChart(props: {
  readonly shape: ChartShape;
  readonly names: readonly string[];
  readonly groups: readonly ChartGroup[];
}): ReactNode {
  const { groups } = props;
  const [groupIndex, setGroupIndex] = useState(0);
  const group = groups[groupIndex] ?? groups[0];
  if (group === undefined) {
    return null;
  }
  const isSingle = group.series.length === 1;
  return (
    <div className={styles.chart}>
      <div className={styles.legend}>
        {groups.length > 1
          ? groups.map((each, index) => (
              <PanelButton
                key={each.unit}
                label={each.unit === '' ? (each.series[0]?.name ?? '') : each.unit}
                isPressed={each === group}
                onClick={() => setGroupIndex(index)}
              />
            ))
          : null}
        {group.series.map((series, index) => (
          <span key={index} className={styles.legendItem}>
            {isSingle ? null : <i style={{ background: colorOf(index) }} />}
            {series.name}
          </span>
        ))}
      </div>
      <Plot shape={props.shape} names={props.names} group={group} />
    </div>
  );
}
