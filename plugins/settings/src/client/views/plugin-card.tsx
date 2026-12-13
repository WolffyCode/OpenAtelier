import { formatMessage } from '@openatelier/sdk';
import { hasIcon, Icon, joinClassNames, Switch } from '@openatelier/ui';
import type { KeyboardEvent, MouseEvent, ReactNode } from 'react';
import type { PluginCardView } from '../models/plugin-cards.ts';
import type { DisableImpact } from '../models/plugin-detail.ts';
import type { ListedCard } from '../models/plugin-pages.ts';
import { MenuButton } from './menu-button.tsx';
import { usePluginText } from './plugin-text.ts';
import styles from './plugins-view.module.css';

const FALLBACK_ICON = 'puzzle';
const ICON_SIZES = { card: 22, large: 28 } as const;
const INSTALL_LATEST = 'install-latest';
const RESTORE_BUNDLED = 'restore-bundled';
const PLAIN_BUTTON = 'button';
const ROLE_BUTTON = 'button';
const OPEN_KEYS: ReadonlySet<string> = new Set(['Enter', ' ']);

/** 插件清单写的图标名；没写、或者图标表里没有，用拼图。 */
export function iconOf(icon: string | undefined): string {
  return icon !== undefined && hasIcon(icon) ? icon : FALLBACK_ICON;
}

/**
 * 一个插件的图标，放在按分类上色的底板上（需求 0271，设置稿第 4.4.4 节）：清单里写的；没写、或者图标表里没有，用拼图。
 * `plate` 见 {@link PluginCardView.plate}；`size` 卡上 40、详情头上 52。
 */
export function PluginIcon(props: {
  readonly icon: string | undefined;
  readonly plate: string;
  readonly size?: keyof typeof ICON_SIZES;
}): ReactNode {
  const name = iconOf(props.icon);
  const size = props.size ?? 'card';
  return (
    <span
      className={joinClassNames(styles.cardIcon, styles.plated)}
      data-plate={props.plate}
      data-size={size}
    >
      <Icon name={name} size={ICON_SIZES[size]} />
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

// 「安装 ▾」：没装、软件自带它的，「装最新的」（要下载，连不上时灰着）和「装回软件自带的 x」（不用下载）
function InstallMenu(props: {
  readonly card: PluginCardView;
  readonly bundled: string;
  readonly onAction: () => void;
  readonly onRestoreBundled: () => void;
}): ReactNode {
  const { card, bundled, onAction, onRestoreBundled } = props;
  const text = usePluginText();
  const name = text.display(card.name);
  const latest = card.action.kind === 'install' ? card.action.version : undefined;
  const entries = [
    {
      kind: 'item',
      id: INSTALL_LATEST,
      label: formatMessage(text.texts.installLatest, { version: latest ?? '' }),
      hint: latest === undefined ? text.action(card.action) : text.texts.installLatestHint,
      isDisabled: latest === undefined || !card.isActionEnabled,
    },
    {
      kind: 'item',
      id: RESTORE_BUNDLED,
      label: formatMessage(text.texts.restoreBundled, { version: bundled }),
      hint: text.texts.restoreBundledHint,
    },
  ] as const;
  return (
    <MenuButton
      label={formatMessage(text.texts.installMenu, { name })}
      menuLabel={formatMessage(text.texts.installMenu, { name })}
      className={styles.primary}
      entries={entries}
      onChoose={(id) => (id === RESTORE_BUNDLED ? onRestoreBundled() : onAction())}
    >
      {text.texts.actionInstallMenu}
    </MenuButton>
  );
}

function ActionCell(props: {
  readonly card: PluginCardView;
  readonly onAction: () => void;
  readonly onRestoreBundled: () => void;
}): ReactNode {
  const { card, onAction } = props;
  const text = usePluginText();
  if (card.bundledOffer !== undefined) {
    return (
      <InstallMenu
        card={card}
        bundled={card.bundledOffer}
        onAction={onAction}
        onRestoreBundled={props.onRestoreBundled}
      />
    );
  }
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

/** 卡上能点的几样：进详情、主操作、「安装 ▾」里装回自带的、「不再显示」、停用前那一块的「停用」「取消」。 */
export interface PluginCardHandlers {
  readonly onOpen: () => void;
  readonly onAction: () => void;
  readonly onRestoreBundled: () => void;
  readonly onDismiss: () => void;
  readonly onConfirmDisable: () => void;
  readonly onCancelDisable: () => void;
}

/** 卡底一行：版本（有新版本加箭头）、状态、主操作、以前装过的「不再显示」；「要处理」的大卡也用它。 */
export function CardFoot(props: {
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
      <ActionCell
        card={card}
        onAction={handlers.onAction}
        onRestoreBundled={handlers.onRestoreBundled}
      />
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
      data-plate={card.plate}
      className={joinClassNames(styles.card, styles.plated, TONE_CLASSES[card.tone])}
      onClick={handlers.onOpen}
      onKeyDown={handleKey}
    >
      <PluginIcon icon={card.icon} plate={card.plate} />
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
