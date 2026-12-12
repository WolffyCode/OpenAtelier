import type { CardState, TabState } from '@openatelier/client-core';
import { formatMessage, type CardTypeDefinition } from '@openatelier/sdk';
import { cardColorValue, Icon, useDisplayText, useText } from '@openatelier/ui';
import type { ReactNode } from 'react';
import { useCanvasEnvironment } from '../canvas/canvas-environment.ts';
import { useZoomTier } from '../canvas/zoom-tier.ts';
import { messages } from '../messages.ts';
import { useCardTypes } from '../runtime-hooks.ts';
import styles from './card-summary.module.css';
import { useTabDisplay } from '../component-host/tab-display.ts';

// 图标按屏幕大小画（样式里乘「1 / 缩放」），交给 Icon 的这个数只定线条粗细：取大图标那一档
const SUMMARY_ICON_SIZE = 28;
const IMAGE_ROLE = 'img';

/** 页签的卡片类型：外壳给的空白页签没有类型。 */
function useCardTypeOf(tab: TabState): CardTypeDefinition | undefined {
  const cardTypes = useCardTypes();
  if (tab.kind !== 'content') {
    return undefined;
  }
  return cardTypes.find((cardType) => cardType.component === tab.component);
}

/** 别的页签的名字，跟页签条上写的一样（别名优先）。 */
function OtherTabName(props: { readonly tab: TabState; readonly separator: string }): ReactNode {
  const display = useDisplayText();
  const tabDisplay = useTabDisplay(props.tab);
  return (
    <>
      {display(tabDisplay.title)}
      {props.separator}
    </>
  );
}

function SummaryFace(props: { readonly card: CardState; readonly activeTab: TabState }): ReactNode {
  const { card, activeTab } = props;
  const text = useText(messages);
  const display = useDisplayText();
  const cardType = useCardTypeOf(activeTab);
  const others = card.tabs.filter((tab) => tab !== activeTab);
  const activeDisplay = useTabDisplay(activeTab);
  const typeName = cardType === undefined ? text.blankTab : display(cardType.title);
  const color = cardType === undefined ? undefined : cardColorValue(cardType.color);
  return (
    <div className={styles.face} style={{ borderTopColor: color }} data-card-summary={card.id}>
      <span className={styles.tile} style={{ backgroundColor: color }}>
        <Icon name={activeDisplay.icon} size={SUMMARY_ICON_SIZE} />
      </span>
      <span className={styles.name}>
        {display(activeDisplay.title)}
        {activeDisplay.isDirty ? (
          <span className={styles.dirtyDot} role={IMAGE_ROLE} aria-label={text.unsavedMark} />
        ) : null}
      </span>
      {others.length > 0 ? (
        <span className={styles.others}>
          {formatMessage(text.otherTabs, { n: others.length })}
          {others.map((tab, index) => (
            <OtherTabName
              key={tab.id}
              tab={tab}
              separator={index === others.length - 1 ? '' : text.tabNameSeparator}
            />
          ))}
        </span>
      ) : null}
      <span className={styles.type}>{typeName}</span>
    </div>
  );
}

/**
 * 摘要面（需求 0189，设计第 3.4 节）：缩到 30% 以下，卡里的内容藏起来，盖上这一面：顶上一条卡片类型的颜色、当前页签的图标、
 * 名字（最多两行）、未保存的点、别的页签、类型名。字按屏幕大小画，10% 时也看得清名字；agent 在跑、等批准这些都在页签图标上，
 * 远远看得见。全是协议里本来就有的东西。不在摘要档时什么都不画。
 */
export function CardSummary(props: { readonly card: CardState }): ReactNode {
  const { zoomTier } = useCanvasEnvironment();
  const tier = useZoomTier(zoomTier);
  const { card } = props;
  const activeTab = card.tabs.find((tab) => tab.id === card.activeTabId) ?? card.tabs[0];
  if (tier !== 'summary' || activeTab === undefined) {
    return null;
  }
  return <SummaryFace card={card} activeTab={activeTab} />;
}
