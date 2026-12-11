import type { CardTypeDefinition, TabId } from '@openatelier/sdk';
import { Button, cardColorValue, Icon, useDisplayText, useText } from '@openatelier/ui';
import type { ReactNode } from 'react';
import { messages } from '../messages.ts';
import { useReportFailure } from '../command-feedback.ts';
import { useCardTypes } from '../runtime-hooks.ts';
import { PLUGINS_TAB_ID } from '../settings/system-tabs/plugins-tab.ts';
import { useWorkbench } from '../workbench-context.ts';
import styles from './blank-tab.module.css';
import { useCardActions } from './card-actions.ts';

const TILE_ICON_SIZE = 26;
const PLAIN_BUTTON = 'button';
const GROUP_ROLE = 'group';

function CardTypeTile(props: {
  readonly cardType: CardTypeDefinition;
  readonly onChoose: () => void;
}): ReactNode {
  const display = useDisplayText();
  const { cardType } = props;
  const name = display(cardType.title);
  return (
    <button
      type={PLAIN_BUTTON}
      className={styles.tile}
      title={name}
      data-card-type={cardType.id}
      onClick={props.onChoose}
    >
      <span
        className={styles.tileIcon}
        style={{ backgroundColor: cardColorValue(cardType.color) }}
        data-color={cardType.color}
      >
        <Icon name={cardType.icon} size={TILE_ICON_SIZE} />
      </span>
      <span className={styles.tileName}>{name}</span>
    </button>
  );
}

// 一种卡片都没有（一个插件都没有）：写明，给「去装插件」直接打开设置的「插件」页签（设计第 7.4 节）
function EmptyGrid(): ReactNode {
  const text = useText(messages);
  const { runtime } = useWorkbench();
  const reportFailure = useReportFailure();
  return (
    <div className={styles.empty}>
      <span>{text.noCardTypes}</span>
      <Button
        onClick={() => {
          runtime.settings.open(PLUGINS_TAB_ID).catch(reportFailure);
        }}
      >
        {text.goInstallPlugins}
      </Button>
    </div>
  );
}

/**
 * 空白页签的内容区：每种已登记的卡片类型一格，按登记顺序排；点哪格，这个页签就原地变成哪种卡片。
 * 宫格从登记表生成（插件声明的卡片种类，不等插件的代码跑），外壳里不写死任何一种卡片。
 */
export function BlankTabBody(props: { readonly tabId: TabId }): ReactNode {
  const text = useText(messages);
  const cardTypes = useCardTypes();
  const actions = useCardActions();
  if (cardTypes.length === 0) {
    return <EmptyGrid />;
  }
  return (
    <div className={styles.grid}>
      <div className={styles.tiles} role={GROUP_ROLE} aria-label={text.cardTypeGrid}>
        {cardTypes.map((cardType) => (
          <CardTypeTile
            key={cardType.id}
            cardType={cardType}
            onChoose={() => actions.fillBlankTab(props.tabId, cardType.id)}
          />
        ))}
      </div>
    </div>
  );
}
