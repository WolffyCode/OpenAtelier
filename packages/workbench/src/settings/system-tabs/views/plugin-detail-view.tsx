import type { MarketPlugin, PluginList } from '@openatelier/protocol';
import { formatMessage, type ModelHandleOf } from '@openatelier/sdk';
import { SettingsNotice, Switch, useModelState, type ViewProps } from '@openatelier/ui';
import type { ReactNode } from 'react';
import { pluginDetailOf, type PluginDetailView as Detail } from '../models/plugin-detail.ts';
import { stepCardOf } from '../models/plugin-steps.ts';
import type { PluginDetailState, pluginDetailModel } from '../models/plugins.ts';
import { CapabilityList, TrustLines } from './plugin-confirm.tsx';
import { PluginIcon } from './plugin-card.tsx';
import { NoticeLine } from './plugins-list-view.tsx';
import { rowKey, usePluginText } from './plugin-text.ts';
import styles from './plugins-view.module.css';

type DetailHandle = ModelHandleOf<typeof pluginDetailModel>;

const PLAIN_BUTTON = 'button';
const DANGER = 'danger';
const CHECKBOX = 'checkbox';
const NOTHING = '';
const BYTES_PER_KB = 1024;

function Block(props: { readonly title: string; readonly children: ReactNode }): ReactNode {
  return (
    <section className={styles.block} aria-label={props.title}>
      <h3 className={styles.blockTitle}>{props.title}</h3>
      {props.children}
    </section>
  );
}

function Head(props: { readonly detail: Detail; readonly model: DetailHandle }): ReactNode {
  const { detail, model } = props;
  const { plugin, card, actions } = detail;
  const text = usePluginText();
  const name = text.display(plugin.name);
  return (
    <div className={styles.head}>
      <PluginIcon icon={plugin.icon} />
      <div className={styles.headText}>
        <span className={styles.headName}>{name}</span>
        <span className={styles.cardSource}>{text.source(card)}</span>
        {plugin.description === undefined ? null : (
          <span className={styles.muted}>{text.display(plugin.description)}</span>
        )}
      </div>
      {actions.canUpdate && plugin.latest !== null ? (
        <button
          type={PLAIN_BUTTON}
          className={styles.primary}
          onClick={() => void model.dispatch('update', {})}
        >
          {formatMessage(text.texts.updateTo, { version: plugin.latest.version })}
        </button>
      ) : null}
      {actions.canInstall && plugin.latest !== null ? (
        <button
          type={PLAIN_BUTTON}
          className={styles.primary}
          onClick={() => void model.dispatch('install', {})}
        >
          {formatMessage(text.texts.installVersion, { version: plugin.latest.version })}
        </button>
      ) : null}
      {actions.canToggle ? (
        <Switch
          label={formatMessage(text.texts.switchLabel, { name })}
          isOn={plugin.isEnabled}
          onChange={(isEnabled) => void model.dispatch('setEnabled', { isEnabled })}
        />
      ) : null}
    </div>
  );
}

function StatusBlock(props: { readonly detail: Detail; readonly model: DetailHandle }): ReactNode {
  const { detail, model } = props;
  const { plugin, card, actions } = detail;
  const text = usePluginText();
  const status =
    card.status === null
      ? text.texts.statusRunning
      : text.pick(`cardStatus:${card.status}`, card.status);
  return (
    <Block title={text.texts.detailStatus}>
      <div className={styles.row}>
        <span>{status}</span>
        {plugin.problem === undefined ? null : (
          <span className={styles.statusBad}>{text.diagnostic(plugin.problem)}</span>
        )}
        {plugin.capability?.available === false ? (
          <span className={styles.muted}>{text.display(plugin.capability.reason)}</span>
        ) : null}
        <span className={styles.spacer} />
        {actions.canReload ? (
          <button
            type={PLAIN_BUTTON}
            className={styles.button}
            onClick={() => void model.dispatch('reload', {})}
          >
            {text.texts.actionReload}
          </button>
        ) : null}
        {plugin.version === undefined ? null : (
          <button
            type={PLAIN_BUTTON}
            className={styles.button}
            onClick={() => void model.dispatch('openLog', {})}
          >
            {text.texts.actionLogs}
          </button>
        )}
      </div>
    </Block>
  );
}

function VersionsBlock(props: {
  readonly plugin: MarketPlugin;
  readonly model: DetailHandle;
  readonly canRollback: boolean;
}): ReactNode {
  const { plugin, model } = props;
  const text = usePluginText();
  if (plugin.version === undefined) {
    return null;
  }
  const origin = text.pick(`origin:${plugin.origin ?? 'market'}`, plugin.origin ?? '');
  return (
    <Block title={text.texts.detailVersions}>
      <span>{formatMessage(text.texts.versionCurrent, { version: plugin.version, origin })}</span>
      {plugin.previousVersion === undefined ? (
        <span className={styles.muted}>{text.texts.versionNoPrevious}</span>
      ) : (
        <div className={styles.row}>
          <span className={styles.muted}>
            {formatMessage(text.texts.versionPrevious, { version: plugin.previousVersion })}
          </span>
          {props.canRollback ? (
            <button
              type={PLAIN_BUTTON}
              className={styles.button}
              onClick={() => void model.dispatch('rollback', {})}
            >
              {formatMessage(text.texts.rollbackTo, { version: plugin.previousVersion })}
            </button>
          ) : null}
        </div>
      )}
      {plugin.skippedVersion === undefined ? null : (
        <span className={styles.muted}>
          {formatMessage(text.texts.versionSkipped, { version: plugin.skippedVersion })}
        </span>
      )}
    </Block>
  );
}

function LatestBlock(props: { readonly plugin: MarketPlugin }): ReactNode {
  const { plugin } = props;
  const text = usePluginText();
  const { latest } = plugin;
  const isShown = latest !== null && (plugin.hasUpdate || plugin.version === undefined);
  if (!isShown) {
    return null;
  }
  const title = plugin.version === undefined ? text.texts.latestVersion : text.texts.newVersion;
  const size = `${Math.max(1, Math.round(latest.size / BYTES_PER_KB))} KB`;
  return (
    <Block title={formatMessage(title, { version: latest.version })}>
      <span className={styles.muted}>
        {formatMessage(text.texts.published, {
          date: new Date(latest.publishedAt).toLocaleDateString(),
          size,
        })}
      </span>
      {latest.blockedBy === undefined ? null : (
        <span className={styles.warning}>{text.diagnostic(latest.blockedBy)}</span>
      )}
      {latest.changes.length === 0 ? (
        <span className={styles.muted}>{text.texts.noChanges}</span>
      ) : (
        <ul className={styles.list}>
          {latest.changes.map((change) => (
            <li key={rowKey(change.version, change.commit)}>{change.title}</li>
          ))}
        </ul>
      )}
    </Block>
  );
}

function RequirementsBlock(props: {
  readonly detail: Detail;
  readonly list: PluginList;
}): ReactNode {
  const { detail, list } = props;
  const text = usePluginText();
  const { host, page } = list.app.pluginApi;
  return (
    <Block title={text.texts.requirements}>
      <span className={styles.muted}>
        {formatMessage(text.texts.requirementApi, { host: host.level, page: page.level })}
      </span>
      {detail.requirements.map((line) => (
        <span key={rowKey(line.kind, line.name)}>
          {formatMessage(text.texts.requirementLine, {
            requirement: formatMessage(
              line.kind === 'plugin' ? text.texts.requirementPlugin : text.texts.requirementService,
              { name: line.name, wanted: line.wanted },
            ),
            optional: line.isOptional ? text.texts.requirementOptional : NOTHING,
            met: line.isMet ? text.texts.requirementMet : text.texts.requirementUnmet,
          })}
        </span>
      ))}
    </Block>
  );
}

function namesOf(list: readonly string[]): string {
  return list.join('、');
}

function ContributesBlock(props: { readonly detail: Detail }): ReactNode {
  const { plugin, usedBy } = props.detail;
  const text = usePluginText();
  const { cardTypes, commands, services, extensionPoints, extensions } = plugin.contributes;
  const lines = [
    cardTypes.length > 0
      ? formatMessage(text.texts.contributesCards, { count: cardTypes.length })
      : null,
    commands > 0 ? formatMessage(text.texts.contributesCommands, { count: commands }) : null,
    services.length > 0
      ? formatMessage(text.texts.contributesServices, { names: namesOf(services) })
      : null,
    extensionPoints.length > 0
      ? formatMessage(text.texts.contributesPoints, { names: namesOf(extensionPoints) })
      : null,
    Object.keys(extensions).length > 0
      ? formatMessage(text.texts.contributesExtensions, { names: namesOf(Object.keys(extensions)) })
      : null,
  ].filter((line) => line !== null);
  const users = usedBy.map((name) => text.display(name));
  return (
    <Block title={text.texts.contributesTitle}>
      {lines.length === 0 ? (
        <span className={styles.muted}>{text.texts.contributesNothing}</span>
      ) : null}
      {lines.map((line) => (
        <span key={line}>{line}</span>
      ))}
      <span className={styles.muted}>
        {users.length === 0
          ? text.texts.usedByNobody
          : formatMessage(text.texts.usedBy, { names: namesOf(users) })}
      </span>
    </Block>
  );
}

function InfoBlock(props: { readonly plugin: MarketPlugin }): ReactNode {
  const { plugin } = props;
  const text = usePluginText();
  const isPersonal = plugin.kind === 'personal';
  return (
    <Block title={text.texts.infoTitle}>
      <span>{formatMessage(text.texts.infoId, { id: plugin.id })}</span>
      <span>{formatMessage(text.texts.infoKind, { kind: text.texts[`kind:${plugin.kind}`] })}</span>
      {plugin.author === undefined ? null : (
        <span>{formatMessage(text.texts.infoAuthor, { author: plugin.author })}</span>
      )}
      {plugin.homepage === undefined ? null : (
        <span>{formatMessage(text.texts.infoHomepage, { homepage: plugin.homepage })}</span>
      )}
      {plugin.license === undefined ? null : (
        <span>{formatMessage(text.texts.infoLicense, { license: plugin.license })}</span>
      )}
      <span>{isPersonal ? text.texts.signaturePersonal : text.texts.signatureOfficial}</span>
    </Block>
  );
}

function UninstallBlock(props: {
  readonly detail: Detail;
  readonly state: PluginDetailState;
  readonly model: DetailHandle;
}): ReactNode {
  const { detail, state, model } = props;
  const { plugin } = detail;
  const text = usePluginText();
  if (!detail.actions.canUninstall && !state.uninstall.isOpen) {
    return plugin.kind === 'system' ? (
      <p className={styles.muted}>{text.texts.systemNote}</p>
    ) : null;
  }
  const name = text.display(plugin.name);
  const hint =
    plugin.kind === 'personal' ? text.texts.uninstallHintPersonal : text.texts.uninstallHint;
  return (
    <Block title={formatMessage(text.texts.uninstallTitle, { name })}>
      <span className={styles.muted}>{formatMessage(hint, { version: plugin.version ?? '' })}</span>
      <UninstallBody state={state} model={model} />
    </Block>
  );
}

// 卸载那一块：没展开是「卸载…」按钮；展开以后是确认，走完、没做成写结果
function UninstallBody(props: {
  readonly state: PluginDetailState;
  readonly model: DetailHandle;
}): ReactNode {
  const { state, model } = props;
  const text = usePluginText();
  if (state.uninstall.isOpen) {
    return isUninstallSettled(state) ? (
      <UninstallOutcome state={state} />
    ) : (
      <UninstallConfirm state={state} model={model} />
    );
  }
  return (
    <div className={styles.actions}>
      <button
        type={PLAIN_BUTTON}
        className={styles.button}
        onClick={() => void model.dispatch('startUninstall', {})}
      >
        {text.texts.uninstallStart}
      </button>
    </div>
  );
}

// 卸载走完、没做成：写结果，不再给按钮；还在走的回 null
function UninstallOutcome(props: { readonly state: PluginDetailState }): ReactNode {
  const { uninstall, market } = props.state;
  const text = usePluginText();
  const phase = uninstall.tracking === null ? null : stepCardOf(uninstall.tracking, market).phase;
  if (phase?.step === 'done') {
    return <span>{text.texts.uninstallDone}</span>;
  }
  if (phase?.step === 'failed') {
    const reason = text.diagnostic(phase.problem);
    return (
      <SettingsNotice tone={DANGER} text={formatMessage(text.texts.failedTitle, { reason })} />
    );
  }
  return null;
}

function isUninstallSettled(state: PluginDetailState): boolean {
  const { tracking } = state.uninstall;
  const step = tracking === null ? null : stepCardOf(tracking, state.market).phase.step;
  return step === 'done' || step === 'failed';
}

// 卸载那一块展开以后：画布上的卡变占位、密钥一律进废纸篓、会用不了的插件、「设置和数据也移到废纸篓」一勾
function UninstallConfirm(props: {
  readonly state: PluginDetailState;
  readonly model: DetailHandle;
}): ReactNode {
  const { state, model } = props;
  const text = usePluginText();
  const { uninstall, market } = state;
  const card = market.cards.find((each) => each.operationId === uninstall.operationId);
  const breaks = card?.breaks.map((each) => text.display(each.name)) ?? [];
  const isWaiting = card === undefined || uninstall.tracking?.confirmed !== null;
  return (
    <>
      <span>{text.texts.uninstallPlaceholder}</span>
      <span>{text.texts.uninstallSecrets}</span>
      {breaks.length === 0 ? null : (
        <span className={styles.warning}>
          {formatMessage(text.texts.uninstallBreaks, { names: namesOf(breaks) })}
        </span>
      )}
      <label className={styles.row}>
        <input
          type={CHECKBOX}
          checked={uninstall.shouldTrashData}
          onChange={(event) =>
            void model.dispatch('setTrashData', { shouldTrashData: event.target.checked })
          }
        />
        {text.texts.uninstallTrashData}
      </label>
      <div className={styles.actions}>
        <button
          type={PLAIN_BUTTON}
          className={styles.button}
          onClick={() => void model.dispatch('cancelUninstall', {})}
        >
          {text.texts.cancel}
        </button>
        <button
          type={PLAIN_BUTTON}
          className={styles.danger}
          disabled={isWaiting}
          onClick={() => void model.dispatch('confirmUninstall', {})}
        >
          {card === undefined ? text.texts.uninstallPreparing : text.texts.uninstallConfirm}
        </button>
      </div>
    </>
  );
}

/** 一个插件的详情卡（设置定稿第 4.4.6 节，骨架有数据的那几节）。 */
export function PluginDetailView(props: ViewProps<DetailHandle>): ReactNode {
  const { model } = props;
  const state = useModelState(model);
  const text = usePluginText();
  const { list } = state.market;
  const detail = list === undefined ? null : pluginDetailOf(list, state.id);
  if (list === undefined || detail === null) {
    return <p className={styles.empty}>{text.texts.gone}</p>;
  }
  return (
    <div className={styles.body}>
      <Head detail={detail} model={model} />
      {detail.notices.map((notice, index) => (
        <NoticeLine
          key={notice.id ?? index}
          notice={{ ...notice, actions: notice.actions.filter((action) => action !== 'details') }}
          list={list}
          onAction={(action) => {
            const commands = { logs: 'openLog', reload: 'reload', rollback: 'rollback' } as const;
            if (action === 'logs' || action === 'reload' || action === 'rollback') {
              void model.dispatch(commands[action], {});
            }
          }}
          onDismiss={(noticeId) => void model.dispatch('dismissNotice', { noticeId })}
        />
      ))}
      {state.failure === null ? null : (
        <SettingsNotice tone={DANGER} text={text.failure(state.failure)} />
      )}
      <StatusBlock detail={detail} model={model} />
      <VersionsBlock
        plugin={detail.plugin}
        model={model}
        canRollback={detail.actions.canRollback}
      />
      <LatestBlock plugin={detail.plugin} />
      <RequirementsBlock detail={detail} list={list} />
      <Block title={text.texts.capabilitiesTitle}>
        <TrustLines trust={detail.trust} />
        <CapabilityList capabilities={detail.capabilities} />
      </Block>
      <ContributesBlock detail={detail} />
      <InfoBlock plugin={detail.plugin} />
      <UninstallBlock detail={detail} state={state} model={model} />
    </div>
  );
}
