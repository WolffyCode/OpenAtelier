import type { ConfirmCard, MarketPlugin, PluginList } from '@openatelier/protocol';
import { formatMessage, type DisplayText } from '@openatelier/sdk';
import { Button, overlaysContract, useDisplayText, useText } from '@openatelier/ui';
import type { ReactNode } from 'react';
import { useShellService } from '../shell-service.ts';
import type { SafeModeMarket } from './safe-mode-market.ts';
import { safeModeMessages } from './safe-mode-messages.ts';
import {
  canToggle,
  hasIndex,
  missingSystemPluginsOf,
  pluginTableOf,
  rollbackVersionOf,
  statusOf,
  type PluginSection,
} from './safe-mode-model.ts';
import styles from './safe-mode.module.css';

type Text = ReturnType<typeof safeModeMessages.pick>;

const GROUP_ROLE = 'group';
const PRIMARY = 'primary';

/** 插件表要的：插件管理、哪些插件这次改过（状态格写「重新载入后生效」）、改过一个时记下。 */
interface PluginsProps {
  readonly market: SafeModeMarket;
  readonly changedIds: ReadonlySet<string>;
  readonly onChanged: (ids: readonly string[]) => void;
}

function statusTextOf(plugin: MarketPlugin, text: Text): string {
  const status = statusOf(plugin);
  if (status === 'failed' && plugin.problem !== undefined) {
    return formatMessage(text.failedBecause, { code: plugin.problem.code });
  }
  return text[`status:${status}`];
}

/** 停用、启用：host 没有确认卡，先过内核的确认框，确认了在这一下点击里调 `setEnabled`。 */
function useToggle(props: PluginsProps): (plugin: MarketPlugin) => void {
  const overlays = useShellService(overlaysContract);
  const text = useText(safeModeMessages);
  const display = useDisplayText();
  return (plugin) => {
    const name = display(plugin.name);
    const isEnabling = !plugin.isEnabled;
    overlays.askToConfirm({
      title: formatMessage(isEnabling ? text.confirmEnable : text.confirmDisable, { name }),
      body: text.confirmBody,
      confirmLabel: text.confirmDo,
      isDanger: !isEnabling,
      onConfirm: () => {
        void props.market
          .call('setEnabled', (hostId) => ({ hostId, id: plugin.id, enabled: isEnabling }))
          .then((isDone) => (isDone ? props.onChanged([plugin.id]) : undefined));
      },
    });
  };
}

function PluginRow(props: {
  readonly plugin: MarketPlugin;
  readonly isChanged: boolean;
  readonly onToggle: (plugin: MarketPlugin) => void;
  readonly onRollback: (plugin: MarketPlugin) => void;
}): ReactNode {
  const { plugin, isChanged } = props;
  const text = useText(safeModeMessages);
  const display = useDisplayText();
  const rollbackVersion = rollbackVersionOf(plugin);
  return (
    <div className={styles.row} data-status={statusOf(plugin)} aria-label={display(plugin.name)}>
      <div className={styles.pluginName}>
        <span>{display(plugin.name)}</span>
        <span className={styles.muted}>{plugin.id}</span>
      </div>
      <span className={styles.muted}>{plugin.version}</span>
      <span className={isChanged ? styles.changed : undefined}>
        {isChanged ? text.changed : statusTextOf(plugin, text)}
      </span>
      <div className={styles.buttons}>
        {canToggle(plugin) ? (
          <Button onClick={() => props.onToggle(plugin)}>
            {plugin.isEnabled ? text.disable : text.enable}
          </Button>
        ) : null}
        {rollbackVersion === undefined ? null : (
          <Button onClick={() => props.onRollback(plugin)}>
            {formatMessage(text.rollback, { version: rollbackVersion })}
          </Button>
        )}
      </div>
    </div>
  );
}

function PluginTable(props: PluginsProps & { readonly list: PluginList }): ReactNode {
  const text = useText(safeModeMessages);
  const onToggle = useToggle(props);
  const onRollback = (plugin: MarketPlugin): void => {
    void props.market.call('rollback', (hostId) => ({ hostId, id: plugin.id }));
  };
  const sections = [...pluginTableOf(props.list).entries()];
  return sections.map(([section, plugins]: [PluginSection, MarketPlugin[]]) => (
    <section key={section} className={styles.section}>
      <h3 className={styles.sectionTitle}>{text[`section:${section}`]}</h3>
      {plugins.length === 0 ? <span className={styles.muted}>{text.sectionEmpty}</span> : null}
      {plugins.map((plugin) => (
        <PluginRow
          key={plugin.id}
          plugin={plugin}
          isChanged={props.changedIds.has(plugin.id)}
          onToggle={onToggle}
          onRollback={onRollback}
        />
      ))}
    </section>
  ));
}

/** 缺系统插件时一块蓝底：列出名字，「装上缺的系统插件（n 个）」；没拿到过总清单写「连上网才能装」。 */
function MissingSystemPlugins(props: {
  readonly market: SafeModeMarket;
  readonly list: PluginList;
}): ReactNode {
  const text = useText(safeModeMessages);
  const display = useDisplayText();
  const missing = missingSystemPluginsOf(props.list);
  if (missing.length === 0) {
    return null;
  }
  const count = missing.length;
  const install = (): void => {
    void props.market.call('install', (hostId) => ({ hostId, ids: missing.map(({ id }) => id) }));
  };
  return (
    <div
      className={styles.missing}
      role={GROUP_ROLE}
      aria-label={formatMessage(text.missingTitle, { count })}
    >
      <strong>{formatMessage(text.missingTitle, { count })}</strong>
      <span>{missing.map((plugin) => display(plugin.name)).join('、')}</span>
      {hasIndex(props.list) ? (
        <Button variant={PRIMARY} onClick={install}>
          {formatMessage(text.installMissing, { count })}
        </Button>
      ) : (
        <span className={styles.muted}>{text.missingOffline}</span>
      )}
    </div>
  );
}

function cardLineOf(item: ConfirmCard['items'][number], name: string, text: Text): string {
  const template = item.change === 'rollback' ? text.cardRollback : text.cardInstall;
  return formatMessage(template, { name, version: item.plugin.version });
}

// 卡上装不上的那个插件叫什么：卡里有它就用名字，没有（要的别的插件）写 id
function nameIn(card: ConfirmCard, id: string, display: (text: DisplayText) => string): string {
  const item = card.items.find(({ plugin }) => plugin.id === id);
  return item === undefined ? id : display(item.plugin.name);
}

/** host 出的确认卡（回到上一个版本、装上缺的）：安全模式页自己画，不借设置的；一张一张确认。 */
function ConfirmCards(props: PluginsProps): ReactNode {
  const text = useText(safeModeMessages);
  const display = useDisplayText();
  const { market } = props;
  return market.view.cards.map((card) => {
    const confirm = (): void => {
      void market
        .call('confirm', (hostId) => ({ hostId, cardId: card.id, unchecked: [] }))
        .then((isDone) =>
          isDone ? props.onChanged(card.items.map(({ plugin }) => plugin.id)) : undefined,
        );
    };
    const cancel = (): void => {
      void market.call('cancel', (hostId) => ({ hostId, operationId: card.operationId }));
    };
    return (
      <div key={card.id} className={styles.card} role={GROUP_ROLE} aria-label={text.cardTitle}>
        <strong>{text.cardTitle}</strong>
        {card.items.map((item) => (
          <span key={item.plugin.id}>{cardLineOf(item, display(item.plugin.name), text)}</span>
        ))}
        {card.problems.map((problem) => (
          <span key={problem.id} className={styles.problem}>
            {formatMessage(text.cardProblem, {
              name: nameIn(card, problem.id, display),
              code: problem.problem.code,
            })}
          </span>
        ))}
        <div className={styles.buttons}>
          <Button variant={PRIMARY} disabled={card.problems.length > 0} onClick={confirm}>
            {text.cardConfirm}
          </Button>
          <Button onClick={cancel}>{text.cardCancel}</Button>
        </div>
      </div>
    );
  });
}

/** 安全模式页的插件那一块：缺的系统插件、等确认的卡、四段插件表；还没连上本机 host 时只写一句。 */
export function SafeModePlugins(props: PluginsProps): ReactNode {
  const text = useText(safeModeMessages);
  const { list } = props.market.view;
  if (list === undefined) {
    return <p className={styles.muted}>{text.notConnected}</p>;
  }
  return (
    <>
      <MissingSystemPlugins market={props.market} list={list} />
      <ConfirmCards {...props} />
      <PluginTable {...props} list={list} />
    </>
  );
}
