import type { JsonValue } from '@openatelier/sdk';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { joinClassNames } from './controls.tsx';
import { Icon } from './icons.tsx';
import { PopupMenu, type PopupMenuEntry } from './popup-menu.tsx';
import { subtleScrollbar } from './scrollbar.ts';
import styles from './settings-parts.module.css';

// 画设置用的零件（需求 0048）：设置里一张卡的内容全由提供方画，用这些零件就跟别的设置长得一样。
// 卡里的按键（↑↓ 在一张卡里走、→ ← 换卡）由外壳管，零件只用按钮这类能聚焦的元素

const PLAIN_BUTTON = 'button';
const SWITCH_ROLE = 'switch';
const IMAGE_ROLE = 'img';
const ALERT_ROLE = 'alert';
const MENU_POPUP = 'menu';
const COLUMN_SCOPE = 'col';
const CHEVRON_ICON = 'chevron-right';
const SELECT_ICON = 'chevron-down';
const SELECT_ICON_SIZE = 13;
const MENU_GAP = 4;
const CHEVRON_SIZE = 15;
const PANE_SELECTOR = '[data-settings-pane]';
const HALF = 2;
// 亮一下：先亮着给眼睛找到，再慢慢退掉
const REVEAL_MS = 1600;
const REVEAL_HOLD = 0.45;
const REVEAL_COLOR = 'color-mix(in srgb, var(--oa-project) 24%, transparent)';

/** 从一张卡里点开的菜单：谁开的、里面有什么、开在哪。 */
interface PaneMenu {
  readonly ownerId: string;
  readonly opener: HTMLElement;
  readonly label: string;
  readonly entries: readonly PopupMenuEntry[];
  readonly onChoose: (id: string) => void;
}

interface PaneMenuHost {
  readonly openOwnerId: string | null;
  readonly toggle: (menu: PaneMenu) => void;
}

const PaneMenuContext = createContext<PaneMenuHost | null>(null);

/**
 * 一张卡的内容区：铺满整张卡，放不下时竖着滚。里面的下拉框点开的菜单也由它放：同一时间只开一个，
 * 画在浏览器的顶层、按窗口摆，不跟着内容滚、不被内容区裁掉（需求 0084）。
 */
export function SettingsPane(props: { readonly children: ReactNode }): ReactNode {
  const [menu, setMenu] = useState<PaneMenu | null>(null);
  const close = useCallback(() => {
    setMenu(null);
    menu?.opener.focus({ preventScroll: true });
  }, [menu]);
  const host = useMemo<PaneMenuHost>(
    () => ({
      openOwnerId: menu?.ownerId ?? null,
      toggle: (next) => (menu?.ownerId === next.ownerId ? close() : setMenu(next)),
    }),
    [menu, close],
  );
  const openerBox = menu?.opener.getBoundingClientRect();
  return (
    <PaneMenuContext value={host}>
      <div className={joinClassNames(styles.pane, subtleScrollbar)} data-settings-pane>
        {props.children}
      </div>
      {menu === null || openerBox === undefined ? null : (
        <PopupMenu
          label={menu.label}
          entries={menu.entries}
          anchor={{ x: openerBox.left, y: openerBox.bottom + MENU_GAP }}
          opener={menu.opener}
          onChoose={(id) => {
            close();
            menu.onChoose(id);
          }}
          onClose={close}
        />
      )}
    </PaneMenuContext>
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
  readonly tags?: ReactNode;
  readonly description?: ReactNode;
  readonly configKey?: string | undefined;
}): ReactNode {
  const hasDescription = props.description !== undefined && props.description !== '';
  return (
    <span className={styles.rowText}>
      <span>
        {props.title}
        {props.tags}
      </span>
      {hasDescription ? <span className={styles.rowDescription}>{props.description}</span> : null}
      {props.configKey === undefined ? null : (
        <code className={styles.configKey}>{props.configKey}</code>
      )}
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

// 只滚这张卡的内容区，挪到刚好整个露出来：在下面就让底边贴着内容区底边，在上面就让顶边贴着顶边
function scrollPaneToShow(element: HTMLElement): void {
  const pane = element.closest(PANE_SELECTOR);
  if (pane === null) {
    return;
  }
  const paneBox = pane.getBoundingClientRect();
  const box = element.getBoundingClientRect();
  if (box.bottom > paneBox.bottom) {
    pane.scrollTop += Math.min(box.bottom - paneBox.bottom, box.top - paneBox.top);
  } else if (box.top < paneBox.top) {
    pane.scrollTop -= paneBox.top - box.top;
  }
}

/**
 * 搜索跳过来、别处打开到这一块时滚到它、亮一下：`revealCount` 变了（不是 0）就来一次。{@link SettingsRow} 用的就是它，
 * 不是一行设置的块（比如一排缩略图）自己用。
 */
export function useSettingsReveal(
  rowRef: RefObject<HTMLElement | null>,
  revealCount: number,
): void {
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
 * 一行设置：左边名字和说明，右边放控件；能存进配置文件的，`configKey` 写出它在文件里的名字，手改时好找（需求 0081）。
 * `revealCount` 变了（不是 0）就滚到这一行、亮一下：搜索跳过来、别处打开到这一行时，模型的 `reveal` 把它加一。
 */
export function SettingsRow(props: {
  readonly title: string;
  /** 名字后面的小标记，比如「改过」。 */
  readonly tags?: ReactNode;
  readonly description?: string | undefined;
  readonly configKey?: string | undefined;
  readonly revealCount?: number | undefined;
  readonly children?: ReactNode;
}): ReactNode {
  const rowRef = useRef<HTMLDivElement>(null);
  useSettingsReveal(rowRef, props.revealCount ?? 0);
  return (
    <div ref={rowRef} className={styles.row} data-settings-row>
      <RowText
        title={props.title}
        tags={props.tags}
        description={props.description}
        configKey={props.configKey}
      />
      <span className={styles.rowEnd}>{props.children}</span>
    </div>
  );
}

/** 几块面板（需求 0081）：卡够宽时并排，窄了上下排。卡宽了就该换排法，不是把一行拉长。 */
export function SettingsPanels(props: { readonly children: ReactNode }): ReactNode {
  return <div className={styles.panels}>{props.children}</div>;
}

/** 一块面板：带框，标题在上，右边可以放一小段说明或者几个按钮（比如「全部恢复默认」）；里面放一行行设置。 */
export function SettingsPanel(props: {
  readonly title: string;
  readonly aside?: ReactNode;
  readonly children: ReactNode;
}): ReactNode {
  const titleId = useId();
  return (
    <section className={styles.panel} aria-labelledby={titleId}>
      <header className={styles.panelHead}>
        <h3 id={titleId}>{props.title}</h3>
        {props.aside === undefined ? null : <span className={styles.aside}>{props.aside}</span>}
      </header>
      {props.children}
    </section>
  );
}

// 表有几列：展开的那一段要占满整行
const TableColumnsContext = createContext(1);

/** 一张表（需求 0081）：列头是 `columns`，没有名字的列（比如放按钮的）写空字符串。 */
export function SettingsTable(props: {
  readonly label: string;
  readonly columns: readonly string[];
  readonly children: ReactNode;
}): ReactNode {
  return (
    <table className={styles.table} aria-label={props.label}>
      <thead>
        <tr>
          {props.columns.map((column, index) => (
            // 列名可能是空的、可能重名，用位置当键
            <th key={index} scope={COLUMN_SCOPE}>
              {column}
            </th>
          ))}
        </tr>
      </thead>
      <TableColumnsContext value={props.columns.length}>
        <tbody>{props.children}</tbody>
      </TableColumnsContext>
    </table>
  );
}

/** 表里的一行，里面放 `<td>`；`revealCount` 跟 {@link SettingsRow} 一样，变了就滚到它、亮一下。 */
export function SettingsTableRow(props: {
  readonly revealCount?: number | undefined;
  readonly isCurrent?: boolean | undefined;
  readonly children: ReactNode;
}): ReactNode {
  const rowRef = useRef<HTMLTableRowElement>(null);
  useSettingsReveal(rowRef, props.revealCount ?? 0);
  return (
    <tr
      ref={rowRef}
      className={styles.tableRow}
      aria-current={props.isCurrent === true ? true : undefined}
      data-settings-row
    >
      {props.children}
    </tr>
  );
}

/**
 * 在上一行下面展开的一段，占满整行，比如改这一行的地方。展开时要是落在卡的可见区外面，就只滚这张卡的内容让它露出来，
 * 不带着外面那一排卡滚。
 */
export function SettingsTableDetail(props: { readonly children: ReactNode }): ReactNode {
  const columnCount = useContext(TableColumnsContext);
  const detailRef = useRef<HTMLTableRowElement>(null);
  useEffect(() => {
    if (detailRef.current !== null) {
      scrollPaneToShow(detailRef.current);
    }
  }, []);
  return (
    <tr ref={detailRef} className={styles.tableDetail}>
      <td colSpan={columnCount}>{props.children}</td>
    </tr>
  );
}

// 从搜索跳过来时这一行可能在很下面；点它、用方向键走到它时本来就看得见，不动
function useShowWhenCurrent(rowRef: RefObject<HTMLElement | null>, isCurrent: boolean): void {
  useEffect(() => {
    const row = rowRef.current;
    const pane = row?.closest(PANE_SELECTOR) ?? null;
    if (!isCurrent || row === null || pane === null) {
      return;
    }
    const paneBox = pane.getBoundingClientRect();
    const rowBox = row.getBoundingClientRect();
    const isShown = rowBox.top >= paneBox.top && rowBox.bottom <= paneBox.bottom;
    if (!isShown) {
      scrollPaneTo(row);
    }
  }, [rowRef, isCurrent]);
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
  const rowRef = useRef<HTMLButtonElement>(null);
  useShowWhenCurrent(rowRef, props.isCurrent);
  return (
    <button
      ref={rowRef}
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
  /** 放在最右边的小标记。 */
  readonly children?: ReactNode;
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
      {props.children}
    </button>
  );
}

/** 蓝点：这一项用户改过，跟默认不一样；`label` 是悬停提示和给读屏的字。 */
export function ChangedDot(props: { readonly label: string }): ReactNode {
  return (
    <span
      role={IMAGE_ROLE}
      aria-label={props.label}
      title={props.label}
      className={styles.changedDot}
    />
  );
}

/** 一段要用户看到的话：没改成、有冲突、配置文件写错了；下面可以放按钮。`tone` 默认是提醒（橙），`danger` 是出了错（红）。 */
export function SettingsNotice(props: {
  readonly text: ReactNode;
  readonly tone?: 'warning' | 'danger';
  readonly children?: ReactNode;
}): ReactNode {
  const className = joinClassNames(styles.notice, props.tone === 'danger' && styles.noticeDanger);
  return (
    <div role={ALERT_ROLE} className={className}>
      <div className={styles.noticeText}>{props.text}</div>
      {props.children}
    </div>
  );
}

/** 下拉框里的一个选项。 */
export interface SettingsOption<Value extends string> {
  readonly value: Value;
  readonly label: string;
}

/**
 * 下拉框：从几个选项里选一个，放在一行设置的右边。`label` 是给读屏的名字。
 * @throws 不在 {@link SettingsPane} 里时
 */
export function SettingsSelect<Value extends string>(props: {
  readonly label: string;
  readonly value: Value;
  readonly options: readonly SettingsOption<Value>[];
  readonly onChange: (value: Value) => void;
}): ReactNode {
  const { label, value, options, onChange } = props;
  const ownerId = useId();
  const menuHost = useContext(PaneMenuContext);
  if (menuHost === null) {
    throw new Error('SettingsSelect 只能放在 SettingsPane 里');
  }
  const choose = (id: string): void => {
    const chosen = options.find((option) => option.value === id);
    if (chosen !== undefined && chosen.value !== value) {
      onChange(chosen.value);
    }
  };
  const entries = options.map((option) => ({
    kind: 'item' as const,
    id: option.value,
    label: option.label,
    isChecked: option.value === value,
  }));
  const current = options.find((option) => option.value === value)?.label ?? value;
  const name = `${label} ${current}`;
  return (
    <button
      type={PLAIN_BUTTON}
      aria-label={name}
      aria-haspopup={MENU_POPUP}
      aria-expanded={menuHost.openOwnerId === ownerId}
      className={styles.select}
      onClick={(event) =>
        menuHost.toggle({ ownerId, opener: event.currentTarget, label, entries, onChoose: choose })
      }
    >
      <span>{current}</span>
      <Icon name={SELECT_ICON} size={SELECT_ICON_SIZE} />
    </button>
  );
}

/** 一个键：`⇧⌘.`。 */
export function KeyCap(props: { readonly children: ReactNode }): ReactNode {
  return <kbd className={styles.keyCap}>{props.children}</kbd>;
}

/** 开关；`label` 是给读屏的名字；`isDisabled` 时灰着、点不动（这会儿改不了，比如没连上后台）。 */
export function Switch(props: {
  readonly label: string;
  readonly isOn: boolean;
  readonly isDisabled?: boolean | undefined;
  readonly onChange: (isOn: boolean) => void;
}): ReactNode {
  return (
    <button
      type={PLAIN_BUTTON}
      role={SWITCH_ROLE}
      aria-label={props.label}
      aria-checked={props.isOn}
      disabled={props.isDisabled}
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
