import { formatMessage, type JsonValue } from '@openatelier/sdk';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { useContentFit } from './content-fit.ts';
import { IconButton, joinClassNames } from './controls.tsx';
import { useText } from './i18n.tsx';
import { Icon } from './icons.tsx';
import { PopupMenu, type PopupMenuEntry } from './popup-menu.tsx';
import { subtleScrollbar } from './scrollbar.ts';
import { settingsPartMessages } from './settings-parts-text.ts';
import styles from './settings-parts.module.css';

// 画设置用的零件（需求 0048，0287 换成设置稿第 3.5 节的样子）：设置里一层的内容由提供方画，用这些零件就跟别的设置长得一样

const PLAIN_BUTTON = 'button';
const SWITCH_ROLE = 'switch';
const IMAGE_ROLE = 'img';
const ALERT_ROLE = 'alert';
const RADIO_GROUP_ROLE = 'radiogroup';
const RADIO_ROLE = 'radio';
const MENU_POPUP = 'menu';
const SELECT_ICON = 'chevrons-up-down';
const SELECT_ICON_SIZE = 13;
const ROW_ICON_SIZE = 14;
const CONFIG_KEY_ICON = 'braces';
const RESET_ICON = 'undo';
const DRILL_ICON = 'chevron-right';
const MENU_GAP = 4;
const MENU_KEY_SEPARATOR = ',';
const PANE_SELECTOR = '[data-settings-pane]';
const HALF = 2;
const ROW_MENU_RESET = 'reset';
const ROW_MENU_COPY = 'copy-key';
// 亮一下：先亮着给眼睛找到，再慢慢退掉
const REVEAL_MS = 1600;
const REVEAL_HOLD = 0.45;
const REVEAL_COLOR = 'color-mix(in srgb, var(--oa-project) 24%, transparent)';

interface MenuPoint {
  readonly x: number;
  readonly y: number;
}

/** 一层里点开的菜单：谁开的、里面有什么、开在哪（不写 `anchor` 就开在 `opener` 下面）。 */
interface PaneMenu {
  readonly ownerId: string;
  readonly opener: HTMLElement;
  readonly label: string;
  readonly entries: readonly PopupMenuEntry[];
  readonly anchor?: MenuPoint | undefined;
  readonly onChoose: (id: string) => void;
}

interface PaneHost {
  readonly openOwnerId: string | null;
  /** 下拉框用：同一个再点一次是关掉。 */
  readonly toggle: (menu: PaneMenu) => void;
  /** 右键用：一律在这次的位置重开，跟浏览器自己的右键菜单一样（0287 一审 S4）。 */
  readonly open: (menu: PaneMenu) => void;
  /** 拷贝配置项名用；页没给就不出「{ }」和菜单里那一项。 */
  readonly copyText: ((text: string) => void) | undefined;
}

const PaneContext = createContext<PaneHost | null>(null);

function menuAnchorOf(menu: PaneMenu): MenuPoint {
  if (menu.anchor !== undefined) {
    return menu.anchor;
  }
  const openerBox = menu.opener.getBoundingClientRect();
  return { x: openerBox.left, y: openerBox.bottom + MENU_GAP };
}

/**
 * 设置一层的内容区：内容在中间排成一栏（`isWide` 时宽一些，快捷键这种表用），放不下时竖着滚；按内容长高时
 * （`useContentFit()` 是 `content`，需求 0270）不自己滚，外面整层一起滚。里面的下拉框、右键一行点开的菜单也由它放：同一时间
 * 只开一个，画在浏览器的顶层、按窗口摆，不跟着内容滚、不被内容区裁掉（需求 0084）。`copyText` 是页面的剪贴板，给了一行设置
 * 才能拷贝配置项名（需求 0287）。
 */
export function SettingsPane(props: {
  readonly isWide?: boolean | undefined;
  readonly copyText?: ((text: string) => void) | undefined;
  readonly children: ReactNode;
}): ReactNode {
  const fit = useContentFit();
  const [menu, setMenu] = useState<PaneMenu | null>(null);
  const close = useCallback(() => {
    setMenu(null);
    menu?.opener.focus({ preventScroll: true });
  }, [menu]);
  const host = useMemo<PaneHost>(
    () => ({
      openOwnerId: menu?.ownerId ?? null,
      toggle: (next) => (menu?.ownerId === next.ownerId ? close() : setMenu(next)),
      open: setMenu,
      copyText: props.copyText,
    }),
    [menu, close, props.copyText],
  );
  // 换了开的位置就换一个菜单：同一行再右键，菜单在新位置从头摆
  const menuAnchor = menu === null ? null : menuAnchorOf(menu);
  const menuKey = menuAnchor === null ? '' : [menuAnchor.x, menuAnchor.y].join(MENU_KEY_SEPARATOR);
  return (
    <PaneContext value={host}>
      <div
        className={joinClassNames(styles.pane, subtleScrollbar)}
        data-settings-pane
        data-fit={fit}
        data-wide={props.isWide === true}
      >
        <div className={styles.column}>{props.children}</div>
      </div>
      {menu === null || menuAnchor === null ? null : (
        <PopupMenu
          key={menuKey}
          label={menu.label}
          entries={menu.entries}
          anchor={menuAnchor}
          opener={menu.opener}
          onChoose={(id) => {
            close();
            menu.onChoose(id);
          }}
          onClose={close}
        />
      )}
    </PaneContext>
  );
}

// 只滚这一层的内容区：scrollIntoView 会连外面一起滚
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

// 只滚这一层的内容区，挪到刚好整个露出来：在下面就让底边贴着内容区底边，在上面就让顶边贴着顶边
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
 * 一小节（设置稿第 3.5 节）：小节标题（12 号粗 600 浅灰，可以不给），下面一组行；`onResetAll` 给了（这一节有改过的）标题右边出
 * 「全部恢复默认」，`aside` 放在它前面；`note` 是这一组底下的一句说明。
 */
export function SettingsSection(props: {
  /** 不给就不画标题那一行（比如页的第一层下面子页那几行）。 */
  readonly title?: string | undefined;
  readonly aside?: ReactNode;
  readonly onResetAll?: (() => void) | undefined;
  readonly note?: ReactNode;
  readonly children: ReactNode;
}): ReactNode {
  const titleId = useId();
  const text = useText(settingsPartMessages);
  return (
    <section
      className={styles.section}
      aria-labelledby={props.title === undefined ? undefined : titleId}
    >
      {props.title === undefined ? null : (
        <header className={styles.sectionHead}>
          <h3 id={titleId}>{props.title}</h3>
          {props.aside}
          {props.onResetAll === undefined ? null : (
            <button type={PLAIN_BUTTON} className={styles.linkButton} onClick={props.onResetAll}>
              {text.resetAll}
            </button>
          )}
        </header>
      )}
      <div className={styles.sectionRows}>{props.children}</div>
      {props.note === undefined ? null : <p className={styles.sectionNote}>{props.note}</p>}
    </section>
  );
}

/** 一行设置改没改过、默认是什么、怎么恢复：零件只画按钮和提示，默认值由页的模型从配置的声明里取（需求 0287）。 */
export interface SettingsChange {
  readonly isChanged: boolean;
  /** 提示里写的默认值，比如「14 px」「跟随系统」。 */
  readonly defaultText: string;
  readonly onReset: () => void;
}

function RowText(props: {
  readonly title: ReactNode;
  readonly tags?: ReactNode;
  readonly description?: ReactNode;
}): ReactNode {
  const hasDescription = props.description !== undefined && props.description !== '';
  return (
    <span className={styles.rowText}>
      <span className={styles.rowTitle}>
        {props.title}
        {props.tags}
      </span>
      {hasDescription ? <span className={styles.rowDescription}>{props.description}</span> : null}
    </span>
  );
}

/** 悬停一行才出的「{ }」：点了拷贝配置项名。页没给剪贴板就不画。 */
function ConfigKeyButton(props: { readonly configKey: string | undefined }): ReactNode {
  const copyText = useContext(PaneContext)?.copyText;
  const text = useText(settingsPartMessages);
  const { configKey } = props;
  if (configKey === undefined || copyText === undefined) {
    return null;
  }
  return (
    <IconButton
      icon={CONFIG_KEY_ICON}
      iconSize={ROW_ICON_SIZE}
      label={formatMessage(text.copyKeyHint, { key: configKey })}
      className={styles.configKey}
      onClick={() => copyText(configKey)}
    />
  );
}

/** 改过才出的「恢复默认」，提示里写默认值。 */
function ResetButton(props: { readonly change: SettingsChange | undefined }): ReactNode {
  const text = useText(settingsPartMessages);
  const { change } = props;
  if (change?.isChanged !== true) {
    return null;
  }
  return (
    <IconButton
      icon={RESET_ICON}
      iconSize={ROW_ICON_SIZE}
      label={text.resetDefault}
      title={formatMessage(text.resetDefaultTo, { value: change.defaultText })}
      onClick={change.onReset}
    />
  );
}

/** 右键一行出的菜单：「恢复默认」（没改过灰着）、「拷贝配置项名」；两样都没有就照浏览器自己的右键。 */
function useRowMenu(row: {
  readonly title: string;
  readonly change: SettingsChange | undefined;
  readonly configKey: string | undefined;
}): ((event: MouseEvent<HTMLElement>) => void) | undefined {
  const host = useContext(PaneContext);
  const ownerId = useId();
  const text = useText(settingsPartMessages);
  const { change, configKey } = row;
  const copyText = host?.copyText;
  const canCopy = configKey !== undefined && copyText !== undefined;
  if (host === null || (change === undefined && !canCopy)) {
    return undefined;
  }
  const resetEntry: PopupMenuEntry = {
    kind: 'item',
    id: ROW_MENU_RESET,
    label: text.resetDefault,
    isDisabled: change?.isChanged !== true,
  };
  const copyEntry: PopupMenuEntry = { kind: 'item', id: ROW_MENU_COPY, label: text.copyKey };
  const entries = [change === undefined ? [] : [resetEntry], canCopy ? [copyEntry] : []].flat();
  const choose = (id: string): void => {
    if (id === ROW_MENU_RESET) {
      change?.onReset();
    } else if (configKey !== undefined) {
      copyText?.(configKey);
    }
  };
  return (event) => {
    event.preventDefault();
    const anchor = { x: event.clientX, y: event.clientY };
    host.open({
      ownerId,
      opener: event.currentTarget,
      label: row.title,
      entries,
      anchor,
      onChoose: choose,
    });
  };
}

// 在一行下面展开的一段（比如改这一行的地方）：展开时落在可见区外面，就只滚这一层的内容让它露出来
function RowDetail(props: { readonly children: ReactNode }): ReactNode {
  const detailRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (detailRef.current !== null) {
      scrollPaneToShow(detailRef.current);
    }
  }, []);
  return (
    <div ref={detailRef} className={styles.rowDetail}>
      {props.children}
    </div>
  );
}

/**
 * 一行设置（设置稿第 3.5 节）：左边名字和说明，右边放控件；窄了控件挪到下一行。`change` 给了就管「改过」：左边一道蓝线、
 * 「恢复默认」按钮、右键菜单；`configKey` 是它在配置文件里的名字，悬停出「{ }」点了拷贝。`revealCount` 变了（不是 0）就滚到
 * 这一行、亮一下：搜索跳过来、别处打开到这一行时，模型的 `reveal` 把它加一。`detail` 是在这一行下面展开的一段。
 */
export function SettingsRow(props: {
  readonly title: string;
  /** 名字后面的小标记，比如「文件里写错了」。 */
  readonly tags?: ReactNode;
  readonly description?: ReactNode;
  readonly configKey?: string | undefined;
  readonly change?: SettingsChange | undefined;
  readonly revealCount?: number | undefined;
  readonly detail?: ReactNode;
  readonly children?: ReactNode;
}): ReactNode {
  const { title, change, configKey } = props;
  const rowRef = useRef<HTMLDivElement>(null);
  useSettingsReveal(rowRef, props.revealCount ?? 0);
  const openMenu = useRowMenu({ title, change, configKey });
  return (
    <div
      ref={rowRef}
      className={styles.row}
      data-settings-row
      data-changed={change?.isChanged === true}
      onContextMenu={openMenu}
    >
      <RowText title={title} tags={props.tags} description={props.description} />
      <span className={styles.rowEnd}>
        <ConfigKeyButton configKey={configKey} />
        <ResetButton change={change} />
        {props.children}
      </span>
      {props.detail === undefined ? null : <RowDetail>{props.detail}</RowDetail>}
    </div>
  );
}

/**
 * 往下一层的一行（设置稿第 3.5 节）：整行是一个按钮（↩、空格也行），右边写现在的值和「›」。回来时焦点落在这一行由设置的层
 * 管。`isChanged` 时左边一道蓝线。
 */
export function SettingsDrillRow(props: {
  readonly title: string;
  readonly description?: ReactNode;
  readonly value?: ReactNode;
  readonly isChanged?: boolean | undefined;
  readonly revealCount?: number | undefined;
  readonly onOpen: () => void;
}): ReactNode {
  const rowRef = useRef<HTMLButtonElement>(null);
  useSettingsReveal(rowRef, props.revealCount ?? 0);
  return (
    <button
      ref={rowRef}
      type={PLAIN_BUTTON}
      className={joinClassNames(styles.row, styles.drillRow)}
      data-settings-row
      data-changed={props.isChanged === true}
      onClick={props.onOpen}
    >
      <RowText title={props.title} description={props.description} />
      <span className={styles.rowEnd}>
        {props.value === undefined ? null : (
          <span className={styles.drillValue}>{props.value}</span>
        )}
        <Icon name={DRILL_ICON} size={ROW_ICON_SIZE} />
      </span>
    </button>
  );
}

/** 分段按钮：两三个选项里选一个，放在一行设置的右边；`label` 是给读屏的名字。 */
export function SegmentedControl<Value extends string>(props: {
  readonly label: string;
  readonly value: Value;
  readonly options: readonly SettingsOption<Value>[];
  readonly onChange: (value: Value) => void;
}): ReactNode {
  const { value, onChange } = props;
  return (
    <span role={RADIO_GROUP_ROLE} aria-label={props.label} className={styles.segmented}>
      {props.options.map((option) => (
        <button
          key={option.value}
          type={PLAIN_BUTTON}
          role={RADIO_ROLE}
          aria-checked={option.value === value}
          className={styles.segment}
          onClick={() => {
            if (option.value !== value) {
              onChange(option.value);
            }
          }}
        >
          {option.label}
        </button>
      ))}
    </span>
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

/** 下拉框、分段按钮里的一个选项。 */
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
  const menuHost = useContext(PaneContext);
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
