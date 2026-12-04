import type { CardState, TabState } from '@openatelier/client-core';
import { formatMessage } from '@openatelier/sdk';
import { Icon, useDisplayText, useText } from '@openatelier/ui';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { useDrag } from '../canvas/drag-store.ts';
import { messages } from '../messages.ts';
import { useTabContent, useTabNotice } from '../runtime-hooks.ts';
import { useWorkbench } from '../workbench-context.ts';
import type { CardActions } from './card-actions.ts';
import styles from './card.module.css';
import { readTabDisplay } from './tab-display.ts';
import { useTabMenu } from './tab-menu.ts';

const TAB_ROLE = 'tab';
const TABLIST_ROLE = 'tablist';
const PLAIN_BUTTON = 'button';
const TAB_ICON_SIZE = 14;
const CLOSE_ICON_SIZE = 12;
const CLOSE_ICON = 'x';
const NOTICE_ICON = 'triangle-alert';
const NOTICE_ICON_SIZE = 12;

// 页签上的小提示：存下来的内容读不出来回到了初始状态，或者这次没能存下来；悬停看原因
function TabNoticeMark(props: { readonly tab: TabState }): ReactNode {
  const text = useText(messages);
  const notice = useTabNotice(props.tab.id);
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

function noSubscription(): () => void {
  return () => undefined;
}

function useTabState(tab: TabState): unknown {
  const content = useTabContent(tab.id);
  const model = content?.status === 'ready' ? content.model : undefined;
  const subscribe = useCallback(
    (listener: () => void) => (model === undefined ? noSubscription() : model.subscribe(listener)),
    [model],
  );
  return useSyncExternalStore(subscribe, () => model?.getState());
}

function TabButton(props: {
  readonly tab: TabState;
  readonly isActive: boolean;
  readonly actions: CardActions;
  readonly onTabPointerDown: (event: PointerEvent<HTMLElement>, tab: TabState) => void;
}): ReactNode {
  const { tab, actions } = props;
  const { runtime } = useWorkbench();
  const text = useText(messages);
  const display = useDisplayText();
  const state = useTabState(tab);
  const tabDisplay = readTabDisplay(runtime, tab, state);
  const isLifted = useDrag((dragState) => dragState.liftedTabId === tab.id);
  const openTabMenu = useTabMenu(tab, actions);
  const title = display(tabDisplay.title);
  return (
    <div
      role={TAB_ROLE}
      aria-selected={props.isActive}
      tabIndex={props.isActive ? 0 : -1}
      className={styles.tab}
      data-tab-id={tab.id}
      data-lifted={isLifted}
      title={title}
      onClick={() => actions.activateTab(tab)}
      onPointerDown={(event) => props.onTabPointerDown(event, tab)}
      onContextMenu={openTabMenu}
    >
      <span className={styles.tabIcon}>
        <Icon name={tabDisplay.icon} size={TAB_ICON_SIZE} />
        {tabDisplay.isDirty ? <span className={styles.dirtyDot} /> : null}
      </span>
      <span className={styles.tabTitle}>{title}</span>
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
function SoleTabTitle(props: { readonly tab: TabState; readonly actions: CardActions }): ReactNode {
  const { runtime } = useWorkbench();
  const display = useDisplayText();
  const state = useTabState(props.tab);
  const openTabMenu = useTabMenu(props.tab, props.actions);
  const tabDisplay = readTabDisplay(runtime, props.tab, state);
  const title = display(tabDisplay.title);
  return (
    <span
      className={styles.soleTitle}
      title={title}
      data-sole-tab-id={props.tab.id}
      onContextMenu={openTabMenu}
    >
      <span className={styles.tabIcon}>
        <Icon name={tabDisplay.icon} size={TAB_ICON_SIZE} />
        {tabDisplay.isDirty ? <span className={styles.dirtyDot} /> : null}
      </span>
      <span className={styles.tabTitle}>{title}</span>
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

/** 页签条这一下竖着的滚轮还能不能把它往那个方向横着滚。 */
function canStripScroll(strip: HTMLElement, deltaY: number): boolean {
  if (deltaY > 0) {
    return strip.scrollLeft + strip.clientWidth < strip.scrollWidth;
  }
  return strip.scrollLeft > 0;
}

// 鼠标滚轮是竖着滚的，画布会把它转成画布横滚（useWheelToHorizontal）；停在页签条上时先滚页签条，
// 不然只有鼠标的人看不到滚出去的页签。滚到头了、按着 Shift，照旧交给画布。触控板横扫浏览器自己会滚
function useWheelScrollsStrip(stripRef: RefObject<HTMLDivElement | null>, hasStrip: boolean): void {
  useEffect(() => {
    const strip = stripRef.current;
    if (strip === null || !hasStrip) {
      return undefined;
    }
    const handleWheel = (event: WheelEvent): void => {
      const isMostlyVertical = Math.abs(event.deltaY) > Math.abs(event.deltaX);
      if (!isMostlyVertical || event.shiftKey || !canStripScroll(strip, event.deltaY)) {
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

/** 卡片标题栏里的页签条：标题、图标、未保存标记从组件的 `tab` 算出来。 */
export function TabStrip(props: {
  readonly card: CardState;
  readonly actions: CardActions;
  readonly onTabPointerDown: (event: PointerEvent<HTMLElement>, tab: TabState) => void;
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
        <SoleTabTitle tab={soleTab} actions={props.actions} />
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
          />
        </TabInsertionWrapper>
      ))}
      {insertion === card.tabs.length ? (
        <span className={styles.tabInsertion} style={{ right: 0 }} />
      ) : null}
    </div>
  );
}

function TabInsertionWrapper(props: {
  readonly isMarked: boolean;
  readonly children: ReactNode;
}): ReactNode {
  if (!props.isMarked) {
    return props.children;
  }
  return (
    <>
      <span className={styles.tabInsertion} />
      {props.children}
    </>
  );
}
