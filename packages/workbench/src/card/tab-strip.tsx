import type { CardState, TabState } from '@openatelier/client-core';
import { formatMessage } from '@openatelier/sdk';
import { Icon, useDisplayText, useText } from '@openatelier/ui';
import { useCallback, useSyncExternalStore, type PointerEvent, type ReactNode } from 'react';
import { useDrag } from '../canvas/drag-store.ts';
import { messages } from '../messages.ts';
import { useTabContent, useTabNotice } from '../runtime-hooks.ts';
import { useWorkbench } from '../workbench-context.ts';
import type { CardActions } from './card-actions.ts';
import styles from './card.module.css';
import { readTabDisplay } from './tab-display.ts';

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
function SoleTabTitle(props: { readonly tab: TabState }): ReactNode {
  const { runtime } = useWorkbench();
  const display = useDisplayText();
  const state = useTabState(props.tab);
  const tabDisplay = readTabDisplay(runtime, props.tab, state);
  const title = display(tabDisplay.title);
  return (
    <span className={styles.soleTitle} title={title}>
      <span className={styles.tabIcon}>
        <Icon name={tabDisplay.icon} size={TAB_ICON_SIZE} />
        {tabDisplay.isDirty ? <span className={styles.dirtyDot} /> : null}
      </span>
      <span className={styles.tabTitle}>{title}</span>
      <TabNoticeMark tab={props.tab} />
    </span>
  );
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
  const [soleTab] = card.tabs;
  if (card.tabs.length === 1 && soleTab !== undefined) {
    return (
      <div className={styles.tabs} data-tab-strip={card.id}>
        <SoleTabTitle tab={soleTab} />
      </div>
    );
  }
  return (
    <div className={styles.tabs} role={TABLIST_ROLE} data-tab-strip={card.id}>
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
