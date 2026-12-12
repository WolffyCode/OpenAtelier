import { formatMessage } from '@openatelier/sdk';
import { hasIcon, Icon, joinClassNames, Switch } from '@openatelier/ui';
import type { KeyboardEvent, MouseEvent, ReactNode } from 'react';
import type { PluginCardView } from '../models/plugin-cards.ts';
import type { DisableImpact } from '../models/plugin-detail.ts';
import type { ListedCard } from '../models/plugin-pages.ts';
import { usePluginText } from './plugin-text.ts';
import styles from './plugins-view.module.css';

const FALLBACK_ICON = 'puzzle';
const CARD_ICON_SIZE = 22;
const PLAIN_BUTTON = 'button';
const ROLE_BUTTON = 'button';
const OPEN_KEYS: ReadonlySet<string> = new Set(['Enter', ' ']);

/** 一个插件的图标：清单里写的；没写、或者图标表里没有，用拼图。 */
export function PluginIcon(props: { readonly icon: string | undefined }): ReactNode {
  const name = props.icon !== undefined && hasIcon(props.icon) ? props.icon : FALLBACK_ICON;
  return (
    <span className={styles.cardIcon}>
      <Icon name={name} size={CARD_ICON_SIZE} />
    </span>
  );
}

const TONE_CLASSES: Readonly<Record<PluginCardView['tone'], string | undefined>> = {
  normal: undefined,
  update: styles.cardUpdate,
  problem: styles.cardProblem,
  dimmed: styles.cardDimmed,
  placeholder: styles.cardPlaceholder,
};

function stopping(handler: () => void): (event: MouseEvent) => void {
  return (event) => {
    // 卡上的按钮不当成点卡片（点卡片是进详情）
    event.stopPropagation();
    handler();
  };
}

function ActionCell(props: {
  readonly card: PluginCardView;
  readonly onAction: () => void;
}): ReactNode {
  const { card, onAction } = props;
  const text = usePluginText();
  const { action } = card;
  if (card.actionMode === 'switch') {
    return (
      <span onClick={(event) => event.stopPropagation()}>
        <Switch
          label={formatMessage(text.texts.switchLabel, { name: text.display(card.name) })}
          isOn={card.isSwitchOn}
          onChange={() => onAction()}
        />
      </span>
    );
  }
  const label = text.action(action);
  if (card.actionMode === 'label') {
    return (
      <span className={styles.muted} title={card.hasLockedHint ? text.texts.lockedHint : undefined}>
        {label}
      </span>
    );
  }
  return (
    <button
      type={PLAIN_BUTTON}
      className={card.isActionPrimary ? styles.primary : styles.button}
      disabled={!card.isActionEnabled}
      onClick={stopping(onAction)}
    >
      {label}
    </button>
  );
}

/** 停用前在卡下面展开说影响（定稿第 4.4.8 节）：画布上的卡变占位、谁会用不了，「停用」「取消」。 */
export function DisableImpactBlock(props: {
  readonly impact: DisableImpact;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}): ReactNode {
  const { impact, onConfirm, onCancel } = props;
  const text = usePluginText();
  const users = impact.usedBy.map((name) => text.display(name)).join('、');
  return (
    <div className={styles.impact} onClick={(event) => event.stopPropagation()}>
      {impact.hasCards ? <span>{text.texts.disableCards}</span> : null}
      {users === '' ? null : (
        <span className={styles.warning}>
          {formatMessage(text.texts.disableUsedBy, { names: users })}
        </span>
      )}
      <div className={styles.actions}>
        <button type={PLAIN_BUTTON} className={styles.button} onClick={onCancel}>
          {text.texts.cancel}
        </button>
        <button type={PLAIN_BUTTON} className={styles.danger} onClick={onConfirm}>
          {text.texts.disable}
        </button>
      </div>
    </div>
  );
}

/** 卡上能点的几样：进详情、主操作、「不再显示」、停用前那一块的「停用」「取消」。 */
export interface PluginCardHandlers {
  readonly onOpen: () => void;
  readonly onAction: () => void;
  readonly onDismiss: () => void;
  readonly onConfirmDisable: () => void;
  readonly onCancelDisable: () => void;
}

// 卡底一行：版本（有新版本加箭头）、状态、主操作、以前装过的「不再显示」
function CardFoot(props: {
  readonly card: ListedCard;
  readonly handlers: PluginCardHandlers;
}): ReactNode {
  const { card, handlers } = props;
  const text = usePluginText();
  return (
    <div className={styles.cardFoot}>
      <span className={styles.version}>{card.version}</span>
      {card.nextVersion === undefined ? null : (
        <span className={styles.next}>
          {formatMessage(text.texts.nextVersion, { version: card.nextVersion })}
        </span>
      )}
      {card.status === null ? null : (
        <span className={card.isStatusBad ? styles.statusBad : styles.status}>
          {text.pick(`cardStatus:${card.status}`, card.status)}
        </span>
      )}
      <span className={styles.spacer} />
      <ActionCell card={card} onAction={handlers.onAction} />
      {card.canDismiss ? (
        <button
          type={PLAIN_BUTTON}
          className={styles.button}
          onClick={stopping(handlers.onDismiss)}
        >
          {text.texts.actionDismissFormer}
        </button>
      ) : null}
    </div>
  );
}

/** 一张插件卡：图标、名字、来源、一句话、版本和状态、一个主操作；点空白处（或回车、空格）进详情。 */
export function PluginCard(props: {
  readonly card: ListedCard;
  readonly isCurrent: boolean;
  readonly handlers: PluginCardHandlers;
}): ReactNode {
  const { card, handlers } = props;
  const text = usePluginText();
  const name = text.display(card.name);
  const handleKey = (event: KeyboardEvent): void => {
    if (event.target === event.currentTarget && OPEN_KEYS.has(event.key)) {
      event.preventDefault();
      handlers.onOpen();
    }
  };
  return (
    <div
      role={ROLE_BUTTON}
      tabIndex={0}
      aria-label={name}
      aria-current={props.isCurrent}
      data-plugin-id={card.id}
      className={joinClassNames(styles.card, TONE_CLASSES[card.tone])}
      onClick={handlers.onOpen}
      onKeyDown={handleKey}
    >
      <PluginIcon icon={card.icon} />
      <span className={styles.cardName}>{name}</span>
      <span className={styles.cardSource}>{text.source(card)}</span>
      {card.description === undefined ? null : (
        <span className={styles.cardLine}>{text.display(card.description)}</span>
      )}
      <CardFoot card={card} handlers={handlers} />
      {card.disable === null ? null : (
        <DisableImpactBlock
          impact={card.disable}
          onConfirm={handlers.onConfirmDisable}
          onCancel={handlers.onCancelDisable}
        />
      )}
    </div>
  );
}
