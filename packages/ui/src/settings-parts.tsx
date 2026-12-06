import type { JsonValue } from '@openatelier/sdk';
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  type ReactNode,
  type RefObject,
} from 'react';
import { joinClassNames } from './controls.tsx';
import { Icon } from './icons.tsx';
import { subtleScrollbar } from './scrollbar.ts';
import styles from './settings-parts.module.css';

// 画设置用的零件（需求 0048）：设置里一张卡的内容全由提供方画，用这些零件就跟别的设置长得一样。
// 卡里的按键（↑↓ 在一张卡里走、→ ← 换卡）由外壳管，零件只用按钮这类能聚焦的元素

const PLAIN_BUTTON = 'button';
const SWITCH_ROLE = 'switch';
const CHEVRON_ICON = 'chevron-right';
const CHEVRON_SIZE = 15;
const PANE_SELECTOR = '[data-settings-pane]';
const HALF = 2;
// 亮一下：先亮着给眼睛找到，再慢慢退掉
const REVEAL_MS = 1600;
const REVEAL_HOLD = 0.45;
const REVEAL_COLOR = 'color-mix(in srgb, var(--oa-project) 24%, transparent)';

/** 一张卡的内容区：铺满整张卡，放不下时竖着滚。 */
export function SettingsPane(props: { readonly children: ReactNode }): ReactNode {
  return (
    <div className={joinClassNames(styles.pane, subtleScrollbar)} data-settings-pane>
      {props.children}
    </div>
  );
}

/** 一张卡的标题；右边可以放一小段说明（几项、什么时候有效）。 */
export function SettingsTitle(props: {
  readonly title: string;
  readonly aside?: string | undefined;
}): ReactNode {
  return (
    <header className={styles.title}>
      <h2>{props.title}</h2>
      {props.aside === undefined ? null : <span className={styles.aside}>{props.aside}</span>}
    </header>
  );
}

/** 一组设置；标题可以不写。 */
export function SettingsSection(props: {
  readonly title?: string | undefined;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <section>
      {props.title === undefined ? null : <h3 className={styles.sectionTitle}>{props.title}</h3>}
      {props.children}
    </section>
  );
}

function RowText(props: {
  readonly title: ReactNode;
  readonly description?: ReactNode;
}): ReactNode {
  const hasDescription = props.description !== undefined && props.description !== '';
  return (
    <span className={styles.rowText}>
      <span>{props.title}</span>
      {hasDescription ? <span className={styles.rowDescription}>{props.description}</span> : null}
    </span>
  );
}

// 只滚这张卡的内容区：scrollIntoView 会连外面那一排卡一起滚
function scrollPaneTo(row: HTMLElement): void {
  const pane = row.closest(PANE_SELECTOR);
  if (pane === null) {
    return;
  }
  const paneBox = pane.getBoundingClientRect();
  const rowBox = row.getBoundingClientRect();
  const offsetInPane = rowBox.top - paneBox.top + pane.scrollTop;
  pane.scrollTop = offsetInPane - (paneBox.height - rowBox.height) / HALF;
}

function useReveal(rowRef: RefObject<HTMLElement | null>, revealCount: number): void {
  useEffect(() => {
    const row = rowRef.current;
    if (row === null || revealCount === 0) {
      return;
    }
    scrollPaneTo(row);
    row.animate(
      [
        { background: REVEAL_COLOR },
        { background: REVEAL_COLOR, offset: REVEAL_HOLD },
        { background: 'transparent' },
      ],
      { duration: REVEAL_MS },
    );
  }, [rowRef, revealCount]);
}

/**
 * 一行设置：左边名字和说明，右边放控件。`revealCount` 变了（不是 0）就滚到这一行、亮一下：
 * 搜索跳过来、别处打开到这一行时，模型的 `reveal` 把它加一。
 */
export function SettingsRow(props: {
  readonly title: string;
  readonly description?: string | undefined;
  readonly revealCount?: number | undefined;
  readonly children?: ReactNode;
}): ReactNode {
  const rowRef = useRef<HTMLDivElement>(null);
  useReveal(rowRef, props.revealCount ?? 0);
  return (
    <div ref={rowRef} className={styles.row} data-settings-row>
      <RowText title={props.title} description={props.description} />
      <span className={styles.rowEnd}>{props.children}</span>
    </div>
  );
}

/** 点了往右开下一张的一行；`isCurrent` 是右边正开着它。 */
export function SettingsLinkRow(props: {
  readonly title: ReactNode;
  readonly description?: ReactNode;
  readonly isCurrent: boolean;
  readonly onSelect: () => void;
  /** 箭头左边放的东西。 */
  readonly children?: ReactNode;
}): ReactNode {
  return (
    <button
      type={PLAIN_BUTTON}
      className={joinClassNames(styles.row, styles.linkRow)}
      aria-current={props.isCurrent}
      onClick={props.onSelect}
    >
      <RowText title={props.title} description={props.description} />
      <span className={styles.rowEnd}>{props.children}</span>
      <span className={styles.chevron}>
        <Icon name={CHEVRON_ICON} size={CHEVRON_SIZE} />
      </span>
    </button>
  );
}

/** 一列列表项外面的留白。 */
export function SettingsList(props: { readonly children: ReactNode }): ReactNode {
  return <div className={styles.list}>{props.children}</div>;
}

/** 列表里的一项，点了往右开；`isCurrent` 是右边正开着它。键盘 ↑↓ 走到它就算选中，跟点一下一样。 */
export function SettingsListItem(props: {
  readonly title: string;
  readonly isCurrent: boolean;
  readonly onSelect: () => void;
}): ReactNode {
  return (
    <button
      type={PLAIN_BUTTON}
      className={styles.listItem}
      aria-current={props.isCurrent}
      data-select-on-arrow
      onClick={props.onSelect}
    >
      <span className={styles.listItemTitle}>{props.title}</span>
    </button>
  );
}

/** 一个键：`⇧⌘.`。 */
export function KeyCap(props: { readonly children: ReactNode }): ReactNode {
  return <kbd className={styles.keyCap}>{props.children}</kbd>;
}

/** 开关；`label` 是给读屏的名字。 */
export function Switch(props: {
  readonly label: string;
  readonly isOn: boolean;
  readonly onChange: (isOn: boolean) => void;
}): ReactNode {
  return (
    <button
      type={PLAIN_BUTTON}
      role={SWITCH_ROLE}
      aria-label={props.label}
      aria-checked={props.isOn}
      className={styles.switch}
      onClick={() => props.onChange(!props.isOn)}
    />
  );
}

type IsOpenNext = (kind: string, target: JsonValue) => boolean;

const NextContext = createContext<IsOpenNext>(() => false);

/** 外壳告诉一张设置卡：它右边开着的是不是某个东西。 */
export function SettingsNextProvider(props: {
  readonly isOpenNext: IsOpenNext;
  readonly children: ReactNode;
}): ReactNode {
  return <NextContext value={props.isOpenNext}>{props.children}</NextContext>;
}

/**
 * 这张卡右边开着的是不是 `kind` 的 `target`（跟打开请求同一套判断）：列表拿它标出当前项，不用自己记选了哪个，
 * 按 Esc 收掉、从搜索跳过来时都跟着变。不在设置里时一律不是。
 */
export function useIsOpenNext(): IsOpenNext {
  return useContext(NextContext);
}
