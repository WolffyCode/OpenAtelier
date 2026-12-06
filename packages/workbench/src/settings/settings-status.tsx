import type { SettingsPageState } from '@openatelier/client-core';
import { formatMessage, type SettingsCardWidth } from '@openatelier/sdk';
import { cardColorValue, joinClassNames, useText } from '@openatelier/ui';
import type { ReactNode, RefObject } from 'react';
import canvasStyles from '../canvas/canvas.module.css';
import { Minimap } from '../canvas/minimap.tsx';
import { messages } from '../messages.ts';
import { useWorkbench } from '../workbench-context.ts';
import { layoutColumns } from './settings-geometry.ts';
import { widthsOf } from './use-arrivals.ts';

// 列着页签的第一张卡也算一张
const NAV_CARD_COUNT = 1;
// 上下各留一点，不盖住「这一屏」那个玻璃框的边
const BLOCK_SPAN = { top: 0.12, height: 0.76 } as const;
// 搜索时右边只有结果那一张；它不属于哪个页签，画成灰的
const RESULTS_WIDTHS: readonly SettingsCardWidth[] = ['form'];
const NO_TAB_COLOR = 'var(--oa-surface4)';

/** 设置开着时的状态栏：缩略图画的是这一排卡，颜色是页签的；第一张卡一直钉着，不画。 */
export function SettingsStatusBar(props: {
  readonly className: string | undefined;
  readonly state: SettingsPageState;
  readonly isSearching: boolean;
  readonly viewWidth: number;
  readonly deckRef: RefObject<HTMLDivElement | null>;
}): ReactNode {
  const { state, isSearching, viewWidth } = props;
  const { runtime } = useWorkbench();
  const text = useText(messages);
  const activeTab =
    isSearching || state.activeTabId === null
      ? undefined
      : runtime.settingsTabs.get(state.activeTabId);
  const color = activeTab === undefined ? NO_TAB_COLOR : cardColorValue(activeTab.color);
  const openedCardCount = state.columns.reduce((count, { cards }) => count + cards.length, 0);
  const cardCount = isSearching ? RESULTS_WIDTHS.length : openedCardCount;
  const { boxes, contentWidth } = layoutColumns(isSearching ? RESULTS_WIDTHS : widthsOf(state));
  const wholeWidth = Math.max(contentWidth, viewWidth);
  const blocks = boxes.map((box) => ({
    key: String(box.left),
    color,
    isFocused: false,
    left: box.left / wholeWidth,
    width: box.width / wholeWidth,
    ...BLOCK_SPAN,
  }));
  return (
    <footer
      className={joinClassNames(canvasStyles.status, props.className)}
      aria-label={text.statusBar}
    >
      <Minimap
        label={text.settingsMinimap}
        blocks={blocks}
        contentWidth={wholeWidth}
        viewWidth={viewWidth}
        viewportRef={props.deckRef}
      />
      <span>{formatMessage(text.cardCount, { n: cardCount + NAV_CARD_COUNT })}</span>
    </footer>
  );
}
