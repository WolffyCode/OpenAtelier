import { formatMessage, type ModelHandleOf } from '@openatelier/sdk';
import { SettingsNotice, Switch, useModelState, type ViewProps } from '@openatelier/ui';
import { useMemo, type ReactNode } from 'react';
import { pluginDetailOf, type PluginDetailView as Detail } from '../models/plugin-detail.ts';
import type { pluginDetailModelOf } from '../models/plugins.ts';
import { DisableImpactBlock, PluginIcon } from './plugin-card.tsx';
import { CapabilityList, TrustLines } from './plugin-confirm.tsx';
import { NoticeLines } from './plugins-list-view.tsx';
import { rowKey, usePluginText } from './plugin-text.ts';
import styles from './plugins-view.module.css';

type DetailHandle = ModelHandleOf<ReturnType<typeof pluginDetailModelOf>>;
type Text = ReturnType<typeof usePluginText>;
type RequirementLine = Detail['requirements']['lines'][number];
type ContributeLine = Detail['contributes'][number];

const PLAIN_BUTTON = 'button';
const DANGER = 'danger';
const CHECKBOX = 'checkbox';
const NOTHING = '';

function Block(props: { readonly title: string; readonly children: ReactNode }): ReactNode {
  return (
    <section className={styles.block} aria-label={props.title}>
      <h3 className={styles.blockTitle}>{props.title}</h3>
      {props.children}
    </section>
  );
}

const HEAD_PRIMARY_KEYS = {
  update: 'updateTo',
  install: 'installVersion',
  reinstall: 'reinstallVersion',
} as const;

function Head(props: { readonly detail: Detail; readonly model: DetailHandle }): ReactNode {
  const { detail, model } = props;
  const { card, head } = detail;
  const { primary, toggle } = head;
  const text = usePluginText();
  const name = text.display(card.name);
  return (
    <div className={styles.head}>
      <PluginIcon icon={card.icon} />
      <div className={styles.headText}>
        <span className={styles.headName}>{name}</span>
        <span className={styles.cardSource}>{text.source(card)}</span>
        {card.description === undefined ? null : (
          <span className={styles.muted}>{text.display(card.description)}</span>
        )}
      </div>
      {primary === null ? null : (
        <button
          type={PLAIN_BUTTON}
          className={styles.primary}
          disabled={!primary.isEnabled}
          onClick={() => void model.dispatch(primary.kind, {})}
        >
          {formatMessage(text.texts[HEAD_PRIMARY_KEYS[primary.kind]], {
            version: primary.version,
          })}
        </button>
      )}
      {toggle === null ? null : (
        <Switch
          label={formatMessage(text.texts.switchLabel, { name })}
          isOn={toggle.isOn}
          onChange={(isEnabled) => void model.dispatch('setEnabled', { isEnabled })}
        />
      )}
    </div>
  );
}

function StatusBlock(props: { readonly detail: Detail; readonly model: DetailHandle }): ReactNode {
  const { detail, model } = props;
  const { status } = detail;
  const text = usePluginText();
  return (
    <Block title={text.texts.detailStatus}>
      <div className={styles.row}>
        <span>{text.pick(`cardStatus:${status.status}`, text.texts.statusRunning)}</span>
        {status.problem === undefined ? null : (
          <span className={styles.statusBad}>{text.diagnostic(status.problem)}</span>
        )}
        {status.unavailableReason === undefined ? null : (
          <span className={styles.muted}>{text.display(status.unavailableReason)}</span>
        )}
        <span className={styles.spacer} />
        {status.canReload ? (
          <button
            type={PLAIN_BUTTON}
            className={styles.button}
            onClick={() => void model.dispatch('reload', {})}
          >
            {text.texts.actionReload}
          </button>
        ) : null}
        {status.canOpenLog ? (
          <button
            type={PLAIN_BUTTON}
            className={styles.button}
            onClick={() => void model.dispatch('openLog', {})}
          >
            {text.texts.actionLogs}
          </button>
        ) : null}
      </div>
      {detail.disable === null ? null : (
        <DisableImpactBlock
          impact={detail.disable}
          onConfirm={() => void model.dispatch('confirmDisable', {})}
          onCancel={() => void model.dispatch('cancelDisable', {})}
        />
      )}
    </Block>
  );
}

function VersionsBlock(props: {
  readonly versions: NonNullable<Detail['versions']>;
  readonly model: DetailHandle;
}): ReactNode {
  const { versions, model } = props;
  const text = usePluginText();
  const origin = text.pick(`origin:${versions.origin}`, versions.origin);
  return (
    <Block title={text.texts.detailVersions}>
      <span>{formatMessage(text.texts.versionCurrent, { version: versions.current, origin })}</span>
      {versions.previous === undefined ? (
        <span className={styles.muted}>{text.texts.versionNoPrevious}</span>
      ) : (
        <div className={styles.row}>
          <span className={styles.muted}>
            {formatMessage(text.texts.versionPrevious, { version: versions.previous })}
          </span>
          {versions.canRollback ? (
            <button
              type={PLAIN_BUTTON}
              className={styles.button}
              onClick={() => void model.dispatch('rollback', {})}
            >
              {formatMessage(text.texts.rollbackTo, { version: versions.previous })}
            </button>
          ) : null}
        </div>
      )}
      {versions.skipped === undefined ? null : (
        <span className={styles.muted}>
          {formatMessage(text.texts.versionSkipped, { version: versions.skipped })}
        </span>
      )}
    </Block>
  );
}

function requirementText(text: Text, line: RequirementLine): string {
  const template =
    line.kind === 'plugin' ? text.texts.requirementPlugin : text.texts.requirementService;
  return formatMessage(text.texts.requirementLine, {
    requirement: formatMessage(template, { name: line.name, wanted: line.wanted }),
    optional: line.isOptional ? text.texts.requirementOptional : NOTHING,
    met: line.isMet ? text.texts.requirementMet : text.texts.requirementUnmet,
  });
}

function RequirementLines(props: { readonly lines: readonly RequirementLine[] }): ReactNode {
  const text = usePluginText();
  return (
    <>
      {props.lines.map((line) => (
        <span key={rowKey(line.kind, line.name)}>{requirementText(text, line)}</span>
      ))}
    </>
  );
}

function LatestBlock(props: { readonly latest: NonNullable<Detail['latest']> }): ReactNode {
  const { latest } = props;
  const text = usePluginText();
  const title = latest.isNew ? text.texts.newVersion : text.texts.latestVersion;
  return (
    <Block title={formatMessage(title, { version: latest.version })}>
      <span className={styles.muted}>
        {formatMessage(text.texts.published, {
          date: new Date(latest.publishedAt).toLocaleDateString(),
          size: formatMessage(text.texts.sizeKb, { size: latest.sizeKb }),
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
      <RequirementLines lines={latest.requirements} />
    </Block>
  );
}

function RequirementsBlock(props: { readonly requirements: Detail['requirements'] }): ReactNode {
  const { requirements } = props;
  const text = usePluginText();
  return (
    <Block title={text.texts.requirements}>
      <span className={styles.muted}>
        {formatMessage(text.texts.requirementApi, {
          host: requirements.hostApi,
          page: requirements.pageApi,
        })}
      </span>
      <RequirementLines lines={requirements.lines} />
    </Block>
  );
}

const CONTRIBUTE_KEYS = {
  cards: 'contributesCards',
  commands: 'contributesCommands',
  services: 'contributesServices',
  points: 'contributesPoints',
  extensions: 'contributesExtensions',
} as const;

function contributeText(text: Text, line: ContributeLine): string {
  const params = 'count' in line ? { count: line.count } : { names: line.names.join('、') };
  return formatMessage(text.texts[CONTRIBUTE_KEYS[line.kind]], params);
}

function ContributesBlock(props: { readonly detail: Detail }): ReactNode {
  const { contributes, usedBy } = props.detail;
  const text = usePluginText();
  const users = usedBy.map((name) => text.display(name)).join('、');
  return (
    <Block title={text.texts.contributesTitle}>
      {contributes.length === 0 ? (
        <span className={styles.muted}>{text.texts.contributesNothing}</span>
      ) : null}
      {contributes.map((line) => (
        <span key={line.kind}>{contributeText(text, line)}</span>
      ))}
      <span className={styles.muted}>
        {users === ''
          ? text.texts.usedByNobody
          : formatMessage(text.texts.usedBy, { names: users })}
      </span>
    </Block>
  );
}

function InfoBlock(props: { readonly detail: Detail }): ReactNode {
  const { id, info } = props.detail;
  const text = usePluginText();
  return (
    <Block title={text.texts.infoTitle}>
      <span>{formatMessage(text.texts.infoId, { id })}</span>
      <span>{formatMessage(text.texts.infoKind, { kind: text.texts[`kind:${info.kind}`] })}</span>
      {info.author === undefined ? null : (
        <span>{formatMessage(text.texts.infoAuthor, { author: info.author })}</span>
      )}
      {info.homepage === undefined ? null : (
        <span>{formatMessage(text.texts.infoHomepage, { homepage: info.homepage })}</span>
      )}
      {info.license === undefined ? null : (
        <span>{formatMessage(text.texts.infoLicense, { license: info.license })}</span>
      )}
      <span>{info.isSigned ? text.texts.signatureOfficial : text.texts.signaturePersonal}</span>
    </Block>
  );
}

type Uninstall = NonNullable<Detail['uninstall']>;

// 卸载那一块展开以后、还没卸完：画布上的卡变占位、密钥一律进废纸篓、会用不了的插件、「设置和数据也移到废纸篓」一勾
function UninstallConfirm(props: {
  readonly uninstall: Uninstall;
  readonly model: DetailHandle;
}): ReactNode {
  const { uninstall, model } = props;
  const text = usePluginText();
  const breaks = uninstall.breaks.map((name) => text.display(name)).join('、');
  const confirmLabels: Partial<Record<Uninstall['step'], string>> = {
    preparing: text.texts.uninstallPreparing,
    confirming: text.texts.uninstallRunning,
  };
  return (
    <>
      <span>{text.texts.uninstallPlaceholder}</span>
      <span>{text.texts.uninstallSecrets}</span>
      {breaks === '' ? null : (
        <span className={styles.warning}>
          {formatMessage(text.texts.uninstallBreaks, { names: breaks })}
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
          disabled={!uninstall.canConfirm}
          onClick={() => void model.dispatch('confirmUninstall', {})}
        >
          {confirmLabels[uninstall.step] ?? text.texts.uninstallConfirm}
        </button>
      </div>
    </>
  );
}

// 卸载那一块的内容：没展开是「卸载…」按钮；展开以后是确认；卸完、没做成写结果
function UninstallBody(props: {
  readonly uninstall: Uninstall;
  readonly model: DetailHandle;
}): ReactNode {
  const { uninstall, model } = props;
  const text = usePluginText();
  if (uninstall.step === 'done') {
    return <span>{text.texts.uninstallDone}</span>;
  }
  if (uninstall.step === 'failed' && uninstall.problem !== undefined) {
    const reason = text.diagnostic(uninstall.problem);
    return (
      <SettingsNotice tone={DANGER} text={formatMessage(text.texts.failedTitle, { reason })} />
    );
  }
  if (uninstall.step === 'idle') {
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
  return <UninstallConfirm uninstall={uninstall} model={model} />;
}

function UninstallBlock(props: {
  readonly detail: Detail;
  readonly model: DetailHandle;
}): ReactNode {
  const { detail, model } = props;
  const { uninstall } = detail;
  const text = usePluginText();
  if (uninstall === null) {
    return null;
  }
  if (uninstall.step === 'system') {
    return <p className={styles.muted}>{text.texts.systemNote}</p>;
  }
  const hint = uninstall.isPersonal ? text.texts.uninstallHintPersonal : text.texts.uninstallHint;
  return (
    <Block
      title={formatMessage(text.texts.uninstallTitle, { name: text.display(detail.card.name) })}
    >
      <span className={styles.muted}>{formatMessage(hint, { version: uninstall.version })}</span>
      <UninstallBody uninstall={uninstall} model={model} />
    </Block>
  );
}

/** 一个插件的详情卡（设置定稿第 4.4.6 节，骨架有数据的那几节）。 */
export function PluginDetailView(props: ViewProps<DetailHandle>): ReactNode {
  const { model } = props;
  const state = useModelState(model);
  const text = usePluginText();
  const { list, cards } = state.market;
  const detail = useMemo(
    () =>
      list === undefined
        ? null
        : pluginDetailOf({
            list,
            cards,
            id: state.id,
            uninstall: state.uninstall,
            isDisableOpen: state.isDisableOpen,
          }),
    [list, cards, state.id, state.uninstall, state.isDisableOpen],
  );
  if (list === undefined || detail === null) {
    return <p className={styles.empty}>{text.texts.gone}</p>;
  }
  const nameOf = (id: string) => list.plugins.find((plugin) => plugin.id === id)?.name;
  return (
    <div className={styles.body}>
      <Head detail={detail} model={model} />
      <NoticeLines
        notices={detail.notices}
        nameOf={nameOf}
        onAction={(key, action) => void model.dispatch('runNoticeAction', { key, action })}
        onDismiss={(noticeId) => void model.dispatch('dismissNotice', { noticeId })}
      />
      {state.failure === null ? null : (
        <SettingsNotice tone={DANGER} text={text.failure(state.failure)} />
      )}
      <StatusBlock detail={detail} model={model} />
      {detail.versions === null ? null : <VersionsBlock versions={detail.versions} model={model} />}
      {detail.latest === null ? null : <LatestBlock latest={detail.latest} />}
      <RequirementsBlock requirements={detail.requirements} />
      <Block title={text.texts.capabilitiesTitle}>
        <TrustLines trust={detail.trust} />
        <CapabilityList capabilities={detail.capabilities} />
      </Block>
      <ContributesBlock detail={detail} />
      <InfoBlock detail={detail} />
      <UninstallBlock detail={detail} model={model} />
    </div>
  );
}
