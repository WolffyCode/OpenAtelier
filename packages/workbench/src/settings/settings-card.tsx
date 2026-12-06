import type { SettingsCard, SettingsColumn } from '@openatelier/client-core';
import type { CardId, JsonValue } from '@openatelier/sdk';
import { SettingsNextProvider, useDisplayText } from '@openatelier/ui';
import { useCallback, type ReactNode } from 'react';
import { CardBox } from '../card/card-box.tsx';
import { TabContentView } from '../card/tab-content.tsx';
import { useTabDisplay } from '../card/tab-display.ts';
import { useSettingsState } from '../runtime-hooks.ts';
import { useWorkbench } from '../workbench-context.ts';
import { CARD_WIDTH_PX } from './settings-geometry.ts';
import styles from './settings.module.css';

const CARD_ROLE = 'group';
// 设置的卡不在画布的格子上，没有列数行数
const OFF_GRID = { cols: 0, rows: 0 } as const;
const CONTENT_TAB = 'content';

function SettingsCardView(props: {
  readonly card: SettingsCard;
  readonly isFocused: boolean;
  readonly onFocus: (cardId: CardId) => void;
}): ReactNode {
  const { card, isFocused, onFocus } = props;
  const { runtime } = useWorkbench();
  const display = useDisplayText();
  const { title } = useTabDisplay({ ...card, id: card.contentId, kind: CONTENT_TAB });
  const { columns } = useSettingsState();
  const isOpenNext = useCallback(
    // columns 换了就是右边开的可能变了：换一个函数，问过它的视图跟着重画
    (kind: string, target: JsonValue) =>
      columns.length > 0 && runtime.settings.isOpenNext(card.id, { kind, target }),
    [runtime, card.id, columns],
  );
  return (
    <section
      role={CARD_ROLE}
      aria-label={display(title)}
      tabIndex={-1}
      className={styles.card}
      data-settings-card={card.id}
      data-content-id={card.contentId}
      data-focused={isFocused}
      onPointerDownCapture={() => onFocus(card.id)}
      onFocusCapture={() => onFocus(card.id)}
    >
      <SettingsNextProvider isOpenNext={isOpenNext}>
        <CardBox
          cells={OFF_GRID}
          renderContent={(size) => (
            // 设置不写画布，画布只读时照样能用
            <TabContentView
              tabId={card.contentId}
              size={size}
              isFocused={isFocused}
              isReadOnly={false}
            />
          )}
        />
      </SettingsNextProvider>
    </section>
  );
}

/** 一列：宽度照档位，里面的卡从上到下平分高度。 */
export function SettingsColumnView(props: {
  readonly column: SettingsColumn;
  readonly focusedCardId: CardId | null;
  readonly onFocus: (cardId: CardId) => void;
}): ReactNode {
  const { column, focusedCardId, onFocus } = props;
  return (
    <div
      className={styles.column}
      style={{ width: CARD_WIDTH_PX[column.width] }}
      data-settings-column
    >
      {column.cards.map((card) => (
        <SettingsCardView
          key={card.id}
          card={card}
          isFocused={card.id === focusedCardId}
          onFocus={onFocus}
        />
      ))}
    </div>
  );
}
