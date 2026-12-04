import type { CardState, TabState } from '@openatelier/client-core';
import type { CardId } from '@openatelier/sdk';
import { Icon, useDisplayText } from '@openatelier/ui';
import type { ReactNode } from 'react';
import { useTabDisplay } from '../card/tab-display.ts';
import styles from './canvas.module.css';

const CRUMB_ICON_SIZE = 14;

function TabCrumb(props: { readonly tab: TabState }): ReactNode {
  const display = useDisplayText();
  const tabDisplay = useTabDisplay(props.tab);
  const title = display(tabDisplay.title);
  return (
    <span className={styles.crumb} title={title} data-status-tab-id={props.tab.id}>
      <Icon name={tabDisplay.icon} size={CRUMB_ICON_SIZE} />
      <span className={styles.crumbName}>{title}</span>
    </span>
  );
}

/**
 * 状态栏左边：选中的卡当前页签的图标和名字。卡片没有自己的名字，标题栏上写的就是页签，
 * 所以这就是「选中的卡」；没有选中的卡、或者选中的卡不在这张画布上时空着（需求 0012）。
 */
export function FocusedTab(props: {
  readonly cards: readonly CardState[];
  readonly focusedCardId: CardId | null;
}): ReactNode {
  const focusedCard = props.cards.find((card) => card.id === props.focusedCardId);
  const activeTab = focusedCard?.tabs.find((tab) => tab.id === focusedCard.activeTabId);
  if (activeTab === undefined) {
    return null;
  }
  return <TabCrumb tab={activeTab} />;
}
