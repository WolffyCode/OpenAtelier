import type { CardState, TabState } from '@openatelier/client-core';
import type { CardId } from '@openatelier/sdk';
import { Icon, useDisplayText } from '@openatelier/ui';
import type { ReactNode } from 'react';
import { tabColorOf, useTabDisplay } from '../card/tab-display.ts';
import { useWorkbench } from '../workbench-context.ts';
import styles from './canvas.module.css';

// 小方块 18 像素，里面的白色图标 11 像素，跟顶栏画布名前的小方块一个样子（需求 0013）
const CRUMB_ICON_SIZE = 11;

function TabCrumb(props: { readonly tab: TabState }): ReactNode {
  const { runtime } = useWorkbench();
  const display = useDisplayText();
  const tabDisplay = useTabDisplay(props.tab);
  const title = display(tabDisplay.title);
  return (
    <span className={styles.crumb} title={title} data-status-tab-id={props.tab.id}>
      <span
        className={styles.crumbTile}
        style={{ backgroundColor: tabColorOf(runtime, props.tab) }}
      >
        <Icon name={tabDisplay.icon} size={CRUMB_ICON_SIZE} />
      </span>
      <span className={styles.crumbName}>{title}</span>
    </span>
  );
}

/**
 * 状态栏左边：选中的卡当前页签的图标（放在卡片类型颜色的小方块里）和名字。卡片没有自己的名字，标题栏上写的就是页签，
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
