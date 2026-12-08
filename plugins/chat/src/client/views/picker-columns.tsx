import { joinClassNames, TextInput } from '@openatelier/ui';
import {
  Fragment,
  useCallback,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import {
  columnLinkOf,
  columnLookOf,
  type ColumnBox,
  type ColumnLink,
  type ColumnLook,
} from '../models/picker-geometry.ts';
import { ROLES } from './aria.ts';
import styles from './picker.module.css';

/** 一栏里的一项。`lead` 在名字前面，`tail` 在后面。 */
export interface PickerItem {
  readonly id: string;
  readonly label: string;
  readonly isSelected: boolean;
  readonly isDisabled?: boolean;
  readonly title?: string | undefined;
  /** 名字下面的第二行（比如模型提供方的说明、出了什么状况）；没有就只有一行。 */
  readonly detail?: string | undefined;
  /** 第二行标橙：出了状况但还能选。 */
  readonly isWarning?: boolean | undefined;
  /** 这一项开始新的一组：先写组名。 */
  readonly heading?: string | undefined;
  readonly lead?: ReactNode;
  readonly tail?: ReactNode;
}

/** 一栏：标题、可有可无的搜索框、里面的项。 */
export interface PickerColumn {
  readonly id: string;
  readonly title: string;
  readonly items: readonly PickerItem[];
  readonly search?:
    | {
        readonly value: string;
        readonly placeholder: string;
        readonly onChange: (value: string) => void;
      }
    | undefined;
}

const LIST = 'data-picker-list';
const ROW = 'data-picker-row';
const CHECKED = 'aria-checked';
const PLAIN_BUTTON = 'button';
const USER_SPACE = 'userSpaceOnUse';
const DOT_RADIUS = 2.7;
// 线的颜色从左到右：绿、蓝、紫；颜色写在 style 里，SVG 的属性里不认 var()
const WIRE_STOPS = [
  { offset: 0, color: 'var(--oa-accent-bright)' },
  { offset: 0.55, color: 'var(--oa-link)' },
  { offset: 1, color: 'var(--oa-file-purple)' },
] as const;

interface PickerLook {
  readonly columns: readonly ColumnLook[];
  readonly links: readonly ColumnLink[];
  readonly width: number;
}

const SELECTION_SEPARATOR = '\n';

function selectedIdOf(column: PickerColumn): string {
  return column.items.find((item) => item.isSelected)?.id ?? '';
}

const EMPTY_LOOK: PickerLook = { columns: [], links: [], width: 0 };

function listsIn(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(`[${LIST}]`)];
}

function measureList(list: HTMLElement): ColumnBox {
  const rows = [...list.querySelectorAll<HTMLElement>(`[${ROW}]`)].map((row) => ({
    top: row.offsetTop,
    height: row.offsetHeight,
    isSelected: row.getAttribute(CHECKED) === String(true),
  }));
  return {
    left: list.offsetLeft,
    top: list.offsetTop,
    width: list.offsetWidth,
    height: list.clientHeight,
    scrollTop: list.scrollTop,
    scrollHeight: list.scrollHeight,
    rows,
  };
}

function measure(root: HTMLElement): PickerLook {
  const boxes = listsIn(root).map(measureList);
  const links = boxes.slice(1).map((box, index) => columnLinkOf(boxes[index] ?? box, box));
  return { columns: boxes.map(columnLookOf), links, width: root.clientWidth };
}

// 不用 scrollIntoView：它会连画布一起滚
function revealSelected(list: HTMLElement): void {
  const selected = list.querySelector<HTMLElement>(`[${ROW}][${CHECKED}="true"]`);
  if (selected === null) {
    return;
  }
  const bottom = selected.offsetTop + selected.offsetHeight;
  if (selected.offsetTop < list.scrollTop) {
    list.scrollTop = selected.offsetTop;
  } else if (bottom > list.scrollTop + list.clientHeight) {
    list.scrollTop = bottom - list.clientHeight;
  }
}

function Wires(props: { readonly links: readonly ColumnLink[]; readonly width: number }) {
  const gradientId = useId();
  const stroke = `url(#${gradientId})`;
  return (
    <svg className={styles.wires} aria-hidden>
      <defs>
        <linearGradient id={gradientId} gradientUnits={USER_SPACE} x1={0} x2={props.width}>
          {WIRE_STOPS.map((stop) => (
            <stop key={stop.offset} offset={stop.offset} style={{ stopColor: stop.color }} />
          ))}
        </linearGradient>
      </defs>
      {props.links.map((link, index) => (
        <g key={index}>
          {link.fan.map((path) => (
            <path key={path} className={styles.faintWire} d={path} />
          ))}
          {link.lit === null ? null : (
            <>
              <path className={styles.wire} stroke={stroke} d={link.lit.path} />
              <path className={styles.spark} d={link.lit.path} />
              {[link.lit.from, link.lit.to].map((end, at) => (
                <circle
                  key={at}
                  className={styles.wireEnd}
                  stroke={stroke}
                  cx={end.x}
                  cy={end.y}
                  r={DOT_RADIUS}
                />
              ))}
            </>
          )}
        </g>
      ))}
    </svg>
  );
}

function Row(props: { readonly item: PickerItem; readonly onPick: () => void }): ReactNode {
  const { item } = props;
  return (
    <button
      type={PLAIN_BUTTON}
      role={ROLES.menuItemRadio}
      aria-checked={item.isSelected}
      className={joinClassNames(styles.row, item.detail !== undefined && styles.twoLines)}
      disabled={item.isDisabled}
      title={item.title}
      // 键盘在弹层上走，不用一项一项 Tab
      tabIndex={-1}
      {...{ [ROW]: item.id }}
      onClick={props.onPick}
    >
      {item.lead}
      {item.detail === undefined ? (
        <span className={styles.rowLabel}>{item.label}</span>
      ) : (
        <span className={styles.rowLines}>
          <span className={styles.rowLabel}>{item.label}</span>
          <span
            className={joinClassNames(styles.rowDetail, item.isWarning === true && styles.warning)}
          >
            {item.detail}
          </span>
        </span>
      )}
      {item.tail}
    </button>
  );
}

// 上下边缘渐隐多宽，交给样式里的遮罩
function fadeStyle(look: ColumnLook | undefined): CSSProperties {
  return Object.fromEntries([
    ['--fade-top', `${look?.fadeTop ?? 0}px`],
    ['--fade-bottom', `${look?.fadeBottom ?? 0}px`],
  ]);
}

function Column(props: {
  readonly column: PickerColumn;
  readonly isActive: boolean;
  readonly look: ColumnLook | undefined;
  readonly onPick: (itemId: string) => void;
  readonly onScroll: () => void;
}): ReactNode {
  const { column, look } = props;
  const { search } = column;
  const highlight = look?.highlight ?? null;
  return (
    <div
      role={ROLES.group}
      aria-label={column.title}
      className={joinClassNames(styles.column, props.isActive && styles.active)}
    >
      <div className={styles.columnTitle}>{column.title}</div>
      {search === undefined ? null : (
        <TextInput
          className={styles.search}
          value={search.value}
          placeholder={search.placeholder}
          aria-label={search.placeholder}
          onChange={(event) => search.onChange(event.target.value)}
        />
      )}
      <div
        className={styles.list}
        style={fadeStyle(look)}
        onScroll={props.onScroll}
        {...{ [LIST]: column.id }}
      >
        {highlight === null ? null : (
          <span
            className={styles.highlight}
            style={{ transform: `translateY(${highlight.top}px)`, height: highlight.height }}
          />
        )}
        {column.items.map((item) => (
          <Fragment key={item.id}>
            {item.heading === undefined ? null : (
              <div className={styles.heading}>{item.heading}</div>
            )}
            <Row item={item} onPick={() => props.onPick(item.id)} />
          </Fragment>
        ))}
      </div>
    </div>
  );
}

/**
 * 从左到右一栏管一栏的选择器：左边选中的，右边列它下面的。选中的几项用细线连着，选中的底和线跟着选择滑过去。
 * `isSingle` 时只显示 `activeId` 那一栏，不画线。
 */
export function PickerColumns(props: {
  readonly columns: readonly PickerColumn[];
  readonly activeId: string;
  readonly isSingle: boolean;
  readonly className?: string | undefined;
  readonly onPick: (columnId: string, itemId: string) => void;
}): ReactNode {
  const { columns, activeId, isSingle } = props;
  const rootRef = useRef<HTMLDivElement>(null);
  const [look, setLook] = useState(EMPTY_LOOK);
  const revealedRef = useRef('');
  const refresh = useCallback(() => {
    if (rootRef.current !== null) {
      setLook(measure(rootRef.current));
    }
  }, []);
  const shown = isSingle ? columns.filter((column) => column.id === activeId) : columns;
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (root === null) {
      return;
    }
    // 选中的换了才滚到它：用户自己滚开了看别的，不拽回来
    const selection = [activeId, ...columns.map(selectedIdOf)].join(SELECTION_SEPARATOR);
    if (revealedRef.current !== selection) {
      revealedRef.current = selection;
      listsIn(root).forEach(revealSelected);
    }
    setLook(measure(root));
  }, [columns, activeId]);
  // 弹层先建好、再放进顶层才有大小：一显示出来就滚到选中的、重新量
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (root === null) {
      return undefined;
    }
    const observer = new ResizeObserver(() => {
      listsIn(root).forEach(revealSelected);
      setLook(measure(root));
    });
    observer.observe(root);
    return () => observer.disconnect();
  }, []);
  return (
    <div
      ref={rootRef}
      className={joinClassNames(styles.columns, isSingle && styles.single, props.className)}
    >
      {isSingle ? null : <Wires links={look.links} width={look.width} />}
      {shown.map((column, index) => (
        <Column
          key={column.id}
          column={column}
          isActive={column.id === activeId}
          look={look.columns[index]}
          onPick={(itemId) => props.onPick(column.id, itemId)}
          onScroll={refresh}
        />
      ))}
    </div>
  );
}
