import { formatMessage } from '@openatelier/sdk';
import { hasIcon, Icon, joinClassNames, Switch } from '@openatelier/ui';
import type { KeyboardEvent, MouseEvent, ReactNode } from 'react';
import type { PluginCardAction, PluginCardView } from '../models/plugin-cards.ts';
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

/** 卡上主操作被点了：交出是哪一种，页签按它调模型（开关另外带开还是关）。 */
export type CardActionHandler = (action: PluginCardAction, isOn?: boolean) => void;

const TONE_CLASSES: Readonly<Record<PluginCardView['tone'], string | undefined>> = {
  normal: undefined,
  update: styles.cardUpdate,
  problem: styles.cardProblem,
  dimmed: styles.cardDimmed,
  placeholder: styles.cardPlaceholder,
};

const PRIMARY_ACTIONS: ReadonlySet<PluginCardAction['kind']> = new Set(['update', 'install']);
// 只是写出来、点不了的：在做的操作、已装、一直开着、要先更新软件
const SHOWN_ONLY: ReadonlySet<PluginCardAction['kind']> = new Set([
  'progress',
  'installed',
  'locked',
  'needs-app',
]);

function stopping(handler: () => void): (event: MouseEvent) => void {
  return (event) => {
    // 卡上的按钮不当成点卡片（点卡片是进详情）
    event.stopPropagation();
    handler();
  };
}

function ActionCell(props: {
  readonly card: PluginCardView;
  readonly onAction: CardActionHandler;
}): ReactNode {
  const { card, onAction } = props;
  const text = usePluginText();
  const { action } = card;
  if (action.kind === 'toggle') {
    return (
      <span onClick={(event) => event.stopPropagation()}>
        <Switch
          label={formatMessage(text.texts.switchLabel, { name: text.display(card.name) })}
          isOn={action.isOn}
          onChange={(isOn) => onAction(action, isOn)}
        />
      </span>
    );
  }
  const label = text.action(action);
  if (SHOWN_ONLY.has(action.kind)) {
    const title = action.kind === 'locked' ? text.texts.lockedHint : undefined;
    return (
      <span className={styles.muted} title={title}>
        {label}
      </span>
    );
  }
  return (
    <button
      type={PLAIN_BUTTON}
      className={PRIMARY_ACTIONS.has(action.kind) ? styles.primary : styles.button}
      onClick={stopping(() => onAction(action))}
    >
      {label}
    </button>
  );
}

/** 一张插件卡：图标、名字、来源、一句话、版本和状态、一个主操作；点空白处（或回车、空格）进详情。 */
export function PluginCard(props: {
  readonly card: PluginCardView;
  readonly isCurrent: boolean;
  readonly onOpen: () => void;
  readonly onAction: CardActionHandler;
  /** 以前装过的个人插件卡上多一个「不再显示」。 */
  readonly onDismiss?: (() => void) | undefined;
}): ReactNode {
  const { card, onOpen, onAction, onDismiss } = props;
  const text = usePluginText();
  const name = text.display(card.name);
  const handleKey = (event: KeyboardEvent): void => {
    if (event.target === event.currentTarget && OPEN_KEYS.has(event.key)) {
      event.preventDefault();
      onOpen();
    }
  };
  const isBad = card.tone === 'problem';
  return (
    <div
      role={ROLE_BUTTON}
      tabIndex={0}
      aria-label={name}
      aria-current={props.isCurrent}
      data-plugin-id={card.id}
      className={joinClassNames(styles.card, TONE_CLASSES[card.tone])}
      onClick={onOpen}
      onKeyDown={handleKey}
    >
      <PluginIcon icon={card.icon} />
      <span className={styles.cardName}>{name}</span>
      <span className={styles.cardSource}>{text.source(card)}</span>
      {card.description === undefined ? null : (
        <span className={styles.cardLine}>{text.display(card.description)}</span>
      )}
      <div className={styles.cardFoot}>
        <span className={styles.version}>{card.version ?? card.nextVersion}</span>
        {card.version !== undefined && card.nextVersion !== undefined ? (
          <span className={styles.next}>
            {formatMessage(text.texts.nextVersion, { version: card.nextVersion })}
          </span>
        ) : null}
        {card.status === null ? null : (
          <span className={isBad ? styles.statusBad : styles.status}>
            {text.pick(`cardStatus:${card.status}`, card.status)}
          </span>
        )}
        <span className={styles.spacer} />
        <ActionCell card={card} onAction={onAction} />
        {onDismiss === undefined ? null : (
          <button type={PLAIN_BUTTON} className={styles.button} onClick={stopping(onDismiss)}>
            {text.texts.actionDismissFormer}
          </button>
        )}
      </div>
    </div>
  );
}
