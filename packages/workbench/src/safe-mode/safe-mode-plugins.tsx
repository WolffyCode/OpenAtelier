import type {
  ConfirmCard,
  MarketPlugin,
  PluginDiagnosticInfo,
  PluginList,
  UiRole,
} from '@openatelier/protocol';
import { formatMessage, type DisplayText } from '@openatelier/sdk';
import {
  Button,
  overlaysContract,
  useDiagnosticText,
  useDisplayText,
  useText,
} from '@openatelier/ui';
import { useState, type ReactNode } from 'react';
import { useStore } from 'zustand';
import { messages } from '../messages.ts';
import { useShellService } from '../shell-service.ts';
import { roleNameOf } from '../ui-group-notices.ts';
import type { SafeModeMarket } from './safe-mode-market.ts';
import { useSafeModeStore } from './safe-mode-store.ts';
import { safeModeMessages } from './safe-mode-messages.ts';
import {
  canToggle,
  missingPlanOf,
  pluginTableOf,
  bundledVersionOf,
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

/** 这一页发起、等确认的操作：只画它们的确认卡（一审 M3：设置、别的窗口发起的卡不在这里确认）。 */
interface OwnOperations {
  readonly ids: ReadonlySet<string>;
  readonly add: (operationId: string) => void;
}

function statusTextOf(
  plugin: MarketPlugin,
  text: Text,
  diagnosticText: (info: PluginDiagnosticInfo) => string,
): string {
  const status = statusOf(plugin);
  if (status === 'failed' && plugin.problem !== undefined) {
    return formatMessage(text.failedBecause, { reason: diagnosticText(plugin.problem) });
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
          .then((output) => (output === undefined ? undefined : props.onChanged([plugin.id])));
      },
    });
  };
}

function PluginRow(props: {
  readonly plugin: MarketPlugin;
  readonly isChanged: boolean;
  readonly onToggle: (plugin: MarketPlugin) => void;
  readonly onRollback: (plugin: MarketPlugin) => void;
  readonly onRestoreBundled: (plugin: MarketPlugin) => void;
}): ReactNode {
  const { plugin, isChanged } = props;
  const text = useText(safeModeMessages);
  const display = useDisplayText();
  const diagnosticText = useDiagnosticText();
  const rollbackVersion = rollbackVersionOf(plugin);
  const bundledVersion = bundledVersionOf(plugin);
  return (
    <div className={styles.row} data-status={statusOf(plugin)} aria-label={display(plugin.name)}>
      <div className={styles.pluginName}>
        <span>{display(plugin.name)}</span>
        <span className={styles.muted}>{plugin.id}</span>
      </div>
      <span className={styles.muted}>{plugin.version}</span>
      <span className={isChanged ? styles.changed : undefined}>
        {isChanged ? text.changed : statusTextOf(plugin, text, diagnosticText)}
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
        {bundledVersion === undefined ? null : (
          <Button onClick={() => props.onRestoreBundled(plugin)}>
            {formatMessage(text.restoreBundled, { version: bundledVersion })}
          </Button>
        )}
      </div>
    </div>
  );
}

function PluginTable(
  props: PluginsProps & { readonly list: PluginList; readonly own: OwnOperations },
): ReactNode {
  const text = useText(safeModeMessages);
  const onToggle = useToggle(props);
  const remember = (output: { readonly operationId: string } | undefined): void => {
    if (output !== undefined) {
      props.own.add(output.operationId);
    }
  };
  const onRollback = (plugin: MarketPlugin): void => {
    void props.market.call('rollback', (hostId) => ({ hostId, id: plugin.id })).then(remember);
  };
  // 从安装包重新装（需求 0268 的 host 操作）：出确认卡，断网也装得回
  const onRestoreBundled = (plugin: MarketPlugin): void => {
    void props.market
      .call('restoreBundled', (hostId) => ({ hostId, ids: [plugin.id] }))
      .then(remember);
  };
  const rolePluginIds = useStore(useSafeModeStore(), (state) => state.rolePluginIds);
  const sections = [...pluginTableOf(props.list, rolePluginIds).entries()];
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
          onRestoreBundled={onRestoreBundled}
        />
      ))}
    </section>
  ));
}

/** 蓝底那块里一句「哪些角色怎么了」；没有这种角色不写。 */
function RolesLine(props: {
  readonly template: string;
  readonly roles: readonly UiRole[];
}): ReactNode {
  const kernel = useText(messages);
  if (props.roles.length === 0) {
    return null;
  }
  const roles = props.roles.map((role) => roleNameOf(role, kernel)).join('、');
  return <span className={styles.muted}>{formatMessage(props.template, { roles })}</span>;
}

/**
 * 必需的角色没人担时一块蓝底：缺几个、缺哪几个角色（需求 0267）。总清单里找得到担这个角色、没装的系统插件，出「装上缺的系统插件」，
 * 走 host 的装和确认卡（需求 0279）；装着没起来的指到插件表，清单里没有、装不了的分开写；还没拿到总清单写「连上网才能装」，断网的
 * 兜底是插件表上的「从安装包重新装」。按钮在点下去等回答、或者要装的插件已经有操作在跑（等确认、下载中）时灰掉，不重复发。
 */
function MissingSystemPlugins(props: {
  readonly market: SafeModeMarket;
  readonly list: PluginList;
  readonly own: OwnOperations;
}): ReactNode {
  const text = useText(safeModeMessages);
  const kernel = useText(messages);
  const missing = useStore(useSafeModeStore(), (state) => state.missingRoles);
  const [isCalling, setCalling] = useState(false);
  if (missing.length === 0) {
    return null;
  }
  const plan = missingPlanOf(props.list, missing);
  const title = formatMessage(text.missingTitle, { count: missing.length });
  const isBusy = isCalling || plan.installable.some(({ operation }) => operation !== undefined);
  const install = (): void => {
    const ids = plan.installable.map(({ id }) => id);
    setCalling(true);
    void props.market
      .call('install', (hostId) => ({ hostId, ids }))
      .then((output) => (output === undefined ? undefined : props.own.add(output.operationId)))
      .finally(() => setCalling(false));
  };
  return (
    <div className={styles.missing} role={GROUP_ROLE} aria-label={title}>
      <strong>{title}</strong>
      <span>{missing.map((role) => roleNameOf(role, kernel)).join('、')}</span>
      <RolesLine template={text.missingInstalledButDown} roles={plan.installedButDown} />
      {plan.isIndexMissing ? <span className={styles.muted}>{text.missingOffline}</span> : null}
      <RolesLine template={text.missingUnavailable} roles={plan.unavailable} />
      <RolesLine template={text.missingUnlisted} roles={plan.unlisted} />
      {plan.installable.length > 0 ? (
        <div className={styles.buttons}>
          <Button variant={PRIMARY} disabled={isBusy} onClick={install}>
            {formatMessage(text.missingInstall, { count: plan.installable.length })}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

// 卡上一项怎么写：回到上一个版本、装回软件自带的、装上缺的；一起改到的别的插件写「换到」
const CARD_LINE_KEYS: Readonly<
  Record<string, 'cardRollback' | 'cardRestoreBundled' | 'cardInstall'>
> = {
  rollback: 'cardRollback',
  'restore-bundled': 'cardRestoreBundled',
  install: 'cardInstall',
};

function cardLineOf(item: ConfirmCard['items'][number], name: string, text: Text): string {
  const key = Object.hasOwn(CARD_LINE_KEYS, item.change) ? CARD_LINE_KEYS[item.change] : undefined;
  const template = key === undefined ? text.cardOther : text[key];
  return formatMessage(template, { name, version: item.plugin.version });
}

// 卡上装不上的那个插件叫什么：卡里有它就用名字，没有（要的别的插件）写 id
function nameIn(card: ConfirmCard, id: string, display: (text: DisplayText) => string): string {
  const item = card.items.find(({ plugin }) => plugin.id === id);
  return item === undefined ? id : display(item.plugin.name);
}

/** host 出的确认卡（回到上一个版本、装上缺的）：安全模式页自己画，不借设置的；一张一张确认。 */
function ConfirmCards(props: PluginsProps & { readonly own: OwnOperations }): ReactNode {
  const text = useText(safeModeMessages);
  const display = useDisplayText();
  const diagnosticText = useDiagnosticText();
  const { market } = props;
  const cards = market.view.cards.filter((card) => props.own.ids.has(card.operationId));
  return cards.map((card) => {
    const confirm = (): void => {
      void market
        .call('confirm', (hostId) => ({ hostId, cardId: card.id, unchecked: [] }))
        .then((output) =>
          output === undefined
            ? undefined
            : props.onChanged(card.items.map(({ plugin }) => plugin.id)),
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
              reason: diagnosticText(problem.problem),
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
  const [ownIds, setOwnIds] = useState<ReadonlySet<string>>(new Set());
  const own: OwnOperations = {
    ids: ownIds,
    add: (operationId) => setOwnIds((before) => new Set([...before, operationId])),
  };
  const { list } = props.market.view;
  if (list === undefined) {
    return <p className={styles.muted}>{text.notConnected}</p>;
  }
  return (
    <>
      <MissingSystemPlugins market={props.market} list={list} own={own} />
      <ConfirmCards {...props} own={own} />
      <PluginTable {...props} list={list} own={own} />
    </>
  );
}
