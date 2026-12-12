import type { CardState, TabState } from '@openatelier/client-core';
import { formatMessage } from '@openatelier/sdk';
import {
  cardColorValue,
  Icon,
  storageContract,
  useContentNotice,
  useDisplayText,
  useText,
} from '@openatelier/ui';
import {
  type CSSProperties,
  useEffect,
  useLayoutEffect,
  useState,
  useRef,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { useCanvasEnvironment } from '../canvas/canvas-environment.ts';
import { useDrag } from '../canvas/drag-store.ts';
import { useShellService } from '../shell-service.ts';
import { canvasMessages } from '../canvas/canvas-messages.ts';
import { useTabArrivalMotion } from './arrival-motion.ts';
import type { CardActions } from './card-actions.ts';
import styles from './card.module.css';
import { tabHoverText, useTabCardType, useTabDisplay } from './tab-display.ts';
import { TabName } from './tab-name.tsx';
import type { OpenTabMenu } from './tab-menu.ts';

const TAB_ROLE = 'tab';
const TABLIST_ROLE = 'tablist';
const PLAIN_BUTTON = 'button';
const TAB_ICON_SIZE = 14;
const CLOSE_ICON_SIZE = 12;
const CLOSE_ICON = 'x';
// 页签条由下面的 TabStrip 标 data-tab-strip
const TAB_STRIP_SELECTOR = '[data-tab-strip]';
const NOTICE_ICON = 'alert';
const NOTICE_ICON_SIZE = 12;
// 插在页签条最后面的那根竖线贴着右边
const AT_STRIP_END = { right: 0 };

// 页签上的小提示：存下来的内容读不出来回到了初始状态，或者这次没能存下来；悬停看原因
function TabNoticeMark(props: { readonly tab: TabState }): ReactNode {
  const text = useText(canvasMessages);
  const notice = useContentNotice(useShellService(storageContract), props.tab.id);
  if (notice === undefined) {
    return null;
  }
  const reason = notice === 'reset' ? text.tabNoticeReset : text.tabNoticeSnapshotFailed;
  return (
    <span className={styles.tabNotice} title={reason} aria-label={reason} data-notice={notice}>
      <Icon name={NOTICE_ICON} size={NOTICE_ICON_SIZE} />
    </span>
  );
}

// 页签上点的右键是这个页签的菜单，不往上传给标题栏（那里出的是当前页签的）
function openMenuOn(event: MouseEvent<HTMLElement>, tab: TabState, openTabMenu: OpenTabMenu): void {
  event.preventDefault();
  event.stopPropagation();
  openTabMenu(tab, { x: event.clientX, y: event.clientY }, event.currentTarget);
}

/** 页签按卡片类型着色（甲，图标规范第 5、7 节）：图标是类型色的浅色，当前页签底下一条类型色的渐变线；空白页签没有类型。 */
function useTabColorStyle(tab: TabState): CSSProperties | undefined {
  const cardType = useTabCardType(tab);
  if (cardType === undefined) {
    return undefined;
  }
  return { ['--tab-color' as string]: cardColorValue(cardType.color) };
}

function TabButton(props: {
  readonly tab: TabState;
  readonly isActive: boolean;
  readonly actions: CardActions;
  readonly onTabPointerDown: (event: PointerEvent<HTMLElement>, tab: TabState) => void;
  readonly onTabMenu: OpenTabMenu;
}): ReactNode {
  const { tab, actions } = props;
  const text = useText(canvasMessages);
  const display = useDisplayText();
  const tabDisplay = useTabDisplay(tab);
  const isLifted = useDrag((dragState) => dragState.liftedTabId === tab.id);
  const title = display(tabDisplay.title);
  const tabRef = useRef<HTMLDivElement>(null);
  const colorStyle = useTabColorStyle(tab);
  const { arrivals } = useCanvasEnvironment();
  useTabArrivalMotion(tabRef, tab.id, arrivals);
  return (
    <div
      ref={tabRef}
      role={TAB_ROLE}
      aria-selected={props.isActive}
      tabIndex={props.isActive ? 0 : -1}
      className={styles.tab}
      style={colorStyle}
      data-tab-id={tab.id}
      data-lifted={isLifted}
      title={tabHoverText(tabDisplay, { display, aliasHover: text.tabAliasHover })}
      onClick={() => actions.activateTab(tab)}
      onPointerDown={(event) => props.onTabPointerDown(event, tab)}
      onContextMenu={(event) => openMenuOn(event, tab, props.onTabMenu)}
    >
      <span className={styles.tabIcon}>
        <Icon name={tabDisplay.icon} size={TAB_ICON_SIZE} />
        {tabDisplay.isDirty ? <span className={styles.dirtyDot} /> : null}
      </span>
      <TabName tab={tab} tabDisplay={tabDisplay} actions={actions} />
      <TabNoticeMark tab={tab} />
      <button
        type={PLAIN_BUTTON}
        className={styles.tabClose}
        aria-label={formatMessage(text.closeTabNamed, { title })}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation();
          actions.closeTab(tab);
        }}
      >
        <Icon name={CLOSE_ICON} size={CLOSE_ICON_SIZE} />
      </button>
    </div>
  );
}

// 卡里只有一个页签时不画页签条，只显示图标和标题：拖它就是拖整张卡
function SoleTabTitle(props: {
  readonly tab: TabState;
  readonly actions: CardActions;
  readonly onTabMenu: OpenTabMenu;
}): ReactNode {
  const text = useText(canvasMessages);
  const display = useDisplayText();
  const tabDisplay = useTabDisplay(props.tab);
  const colorStyle = useTabColorStyle(props.tab);
  return (
    <span
      className={styles.soleTitle}
      style={colorStyle}
      title={tabHoverText(tabDisplay, { display, aliasHover: text.tabAliasHover })}
      data-sole-tab-id={props.tab.id}
      onContextMenu={(event) => openMenuOn(event, props.tab, props.onTabMenu)}
    >
      <span className={styles.tabIcon}>
        <Icon name={tabDisplay.icon} size={TAB_ICON_SIZE} />
        {tabDisplay.isDirty ? <span className={styles.dirtyDot} /> : null}
      </span>
      <TabName tab={props.tab} tabDisplay={tabDisplay} actions={props.actions} />
      <TabNoticeMark tab={props.tab} />
    </span>
  );
}

// 页签条放不下时横着滚：把当前页签滚进视野里（只滚页签条自己，不用 scrollIntoView，免得把画布也滚走）
function revealActiveTab(strip: HTMLElement, activeTabId: string): void {
  const tab = strip.querySelector(`[data-tab-id="${activeTabId}"]`);
  if (!(tab instanceof HTMLElement)) {
    return;
  }
  const left = tab.offsetLeft;
  const right = left + tab.offsetWidth;
  if (left < strip.scrollLeft) {
    strip.scrollLeft = left;
  } else if (right > strip.scrollLeft + strip.clientWidth) {
    strip.scrollLeft = right - strip.clientWidth;
  }
}

// 换了当前页签、加了页签、卡变窄了，当前页签都要还在视野里
function useActiveTabInView(stripRef: RefObject<HTMLDivElement | null>, card: CardState): void {
  const { activeTabId } = card;
  const tabCount = card.tabs.length;
  useLayoutEffect(() => {
    const strip = stripRef.current;
    // 只有一个页签时没有页签条，只显示标题
    if (strip === null || tabCount <= 1) {
      return undefined;
    }
    revealActiveTab(strip, activeTabId);
    const observer = new ResizeObserver(() => revealActiveTab(strip, activeTabId));
    observer.observe(strip);
    return () => observer.disconnect();
  }, [stripRef, activeTabId, tabCount]);
}

function isStripOverflowing(strip: HTMLElement): boolean {
  return strip.scrollWidth > strip.clientWidth + 1;
}

/**
 * 这一下滚轮是不是落在一条放不下的页签条上（需求 0073）：画布判断滚轮归谁时用它，选中的卡的这种页签条归页签条自己滚。
 */
export function isOnOverflowingTabStrip(target: EventTarget | null): boolean {
  const strip = target instanceof Element ? target.closest<HTMLElement>(TAB_STRIP_SELECTOR) : null;
  return strip !== null && isStripOverflowing(strip);
}

// 画布在捕获阶段先认滚轮归谁（canvas/canvas-wheel.ts）：只有这张卡被选中、没按 ⌃、不在拖、页签条放不下时，滚轮才走到这里，
// 这时竖着滚的鼠标滚轮转成横着滚页签条，滚到头了也停住，不带动画布。触控板横扫由浏览器滚页签条，到头了由 overscroll-behavior 拦住
function useWheelScrollsStrip(stripRef: RefObject<HTMLDivElement | null>, hasStrip: boolean): void {
  useEffect(() => {
    const strip = stripRef.current;
    if (strip === null || !hasStrip) {
      return undefined;
    }
    const handleWheel = (event: WheelEvent): void => {
      const isMostlyVertical = Math.abs(event.deltaY) > Math.abs(event.deltaX);
      if (!isMostlyVertical || !isStripOverflowing(strip)) {
        return;
      }
      event.preventDefault();
      strip.scrollLeft += event.deltaY;
    };
    // 要能 preventDefault，不能用被动监听
    strip.addEventListener('wheel', handleWheel, { passive: false });
    return () => strip.removeEventListener('wheel', handleWheel);
  }, [stripRef, hasStrip]);
}

/** 几个页签时页签条此刻占的宽度（需求 0080），标题栏按它摆按钮；只有一个页签时是 `undefined`。 */
export function useTabStripWidth(
  headerRef: RefObject<HTMLElement | null>,
  card: CardState,
): number | undefined {
  const hasStrip = card.tabs.length > 1;
  const [width, setWidth] = useState<number | undefined>(undefined);
  useLayoutEffect(() => {
    const strip = headerRef.current?.querySelector<HTMLElement>(`[data-tab-strip="${card.id}"]`);
    if (!hasStrip || strip === null || strip === undefined) {
      return undefined;
    }
    const measure = (): void => setWidth(Math.ceil(strip.getBoundingClientRect().width));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(strip);
    return () => observer.disconnect();
  }, [headerRef, card.id, hasStrip]);
  return hasStrip ? width : undefined;
}

/** 卡片标题栏里的页签条：标题、图标、未保存标记从组件的 `tab` 算出来。 */
export function TabStrip(props: {
  readonly card: CardState;
  readonly actions: CardActions;
  readonly onTabPointerDown: (event: PointerEvent<HTMLElement>, tab: TabState) => void;
  /** 在页签上点右键：打开这个页签的菜单（需求 0075）。 */
  readonly onTabMenu: OpenTabMenu;
}): ReactNode {
  const { card } = props;
  const insertion = useDrag((dragState) =>
    dragState.tabInsertion?.cardId === card.id ? dragState.tabInsertion.index : null,
  );
  const stripRef = useRef<HTMLDivElement>(null);
  useActiveTabInView(stripRef, card);
  useWheelScrollsStrip(stripRef, card.tabs.length > 1);
  const [soleTab] = card.tabs;
  if (card.tabs.length === 1 && soleTab !== undefined) {
    return (
      <div className={styles.tabs} data-tab-strip={card.id}>
        <TabInsertionWrapper isMarked={insertion === 0}>
          <SoleTabTitle tab={soleTab} actions={props.actions} onTabMenu={props.onTabMenu} />
        </TabInsertionWrapper>
        {insertion === card.tabs.length ? <InsertionMark isAtEnd /> : null}
      </div>
    );
  }
  return (
    <div ref={stripRef} className={styles.tabs} role={TABLIST_ROLE} data-tab-strip={card.id}>
      {card.tabs.map((tab, index) => (
        <TabInsertionWrapper key={tab.id} isMarked={insertion === index}>
          <TabButton
            tab={tab}
            isActive={tab.id === card.activeTabId}
            actions={props.actions}
            onTabPointerDown={props.onTabPointerDown}
            onTabMenu={props.onTabMenu}
          />
        </TabInsertionWrapper>
      ))}
      {insertion === card.tabs.length ? <InsertionMark isAtEnd /> : null}
    </div>
  );
}

/**
 * 页签前面要不要标插入竖线。不管标不标都是同一个结构，竖线出现、消失时页签不重挂（重挂会丢掉刚并进来的页签的淡入）。
 */
function TabInsertionWrapper(props: {
  readonly isMarked: boolean;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <>
      {props.isMarked ? <InsertionMark isAtEnd={false} /> : null}
      {props.children}
    </>
  );
}

/** 页签条里标出合并、拖页签要插到哪的那根竖线；合并松手时小条朝它飞过去（需求 0218）。 */
function InsertionMark(props: { readonly isAtEnd: boolean }): ReactNode {
  return (
    <span
      className={styles.tabInsertion}
      style={props.isAtEnd ? AT_STRIP_END : undefined}
      data-tab-insertion
    />
  );
}
