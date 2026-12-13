import { formatMessage, type ModelHandleOf } from '@openatelier/sdk';
import {
  joinClassNames,
  SettingsNotice,
  SettingsPane,
  SettingsRow,
  SettingsSection,
  Switch,
  useModelState,
  type ViewProps,
} from '@openatelier/ui';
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
const LARGE_ICON = 'large';
const NOTHING = '';
const LIST_SEPARATOR = '、';

const HEAD_PRIMARY_KEYS = {
  update: 'updateTo',
  install: 'installVersion',
  reinstall: 'reinstallVersion',
} as const;

/** 一个能点的小按钮，放在一行设置的右边。 */
function RowButton(props: { readonly label: string; readonly onClick: () => void }): ReactNode {
  return (
    <button type={PLAIN_BUTTON} className={styles.button} onClick={props.onClick}>
      {props.label}
    </button>
  );
}

// 头上名字下面那一行：作者，装着的写在用的版本和状态，没装的写「没装」
function headLineOf(text: Text, detail: Detail): string {
  const { card, versions, info } = detail;
  const state =
    versions === null
      ? text.texts.headNotInstalled
      : formatMessage(text.texts.headInUse, {
          version: versions.current,
          status: text.status(card.status),
        });
  const author = info.kind === 'personal' ? info.author : text.texts.authorOpenAtelier;
  return author === undefined ? state : formatMessage(text.texts.headLine, { author, state });
}

/** 头（设置稿第 4.4.6 节第 1 条）：大图标、名字和类别标签、简介、作者和在用的版本；右边主按钮和开关。 */
function Head(props: { readonly detail: Detail; readonly model: DetailHandle }): ReactNode {
  const { detail, model } = props;
  const { card, head } = detail;
  const { primary, toggle } = head;
  const text = usePluginText();
  const name = text.display(card.name);
  return (
    <div className={joinClassNames(styles.head, styles.plated)} data-plate={card.plate}>
      <PluginIcon icon={card.icon} plate={card.plate} size={LARGE_ICON} />
      <div className={styles.headText}>
        <span className={styles.headName}>
          {name}
          <span className={styles.kindTag} data-kind={card.kind}>
            {text.texts[`kind:${card.kind}`]}
          </span>
        </span>
        {card.description === undefined ? null : (
          <span className={styles.muted}>{text.display(card.description)}</span>
        )}
        <span className={styles.cardSource}>{headLineOf(text, detail)}</span>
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

function StatusSection(props: {
  readonly detail: Detail;
  readonly model: DetailHandle;
}): ReactNode {
  const { detail, model } = props;
  const { status } = detail;
  const text = usePluginText();
  const reason =
    status.problem === undefined ? undefined : (
      <span className={styles.statusBad}>{text.diagnostic(status.problem)}</span>
    );
  const unavailable =
    status.unavailableReason === undefined ? undefined : text.display(status.unavailableReason);
  const impact =
    detail.disable === null ? undefined : (
      <DisableImpactBlock
        impact={detail.disable}
        onConfirm={() => void model.dispatch('confirmDisable', {})}
        onCancel={() => void model.dispatch('cancelDisable', {})}
      />
    );
  return (
    <SettingsSection title={text.texts.detailStatus}>
      <SettingsRow
        title={text.status(status.status)}
        description={reason ?? unavailable}
        detail={impact}
      >
        {status.canReload ? (
          <RowButton
            label={text.texts.actionReload}
            onClick={() => void model.dispatch('reload', {})}
          />
        ) : null}
        {status.canOpenLog ? (
          <RowButton
            label={text.texts.actionLogs}
            onClick={() => void model.dispatch('openLog', {})}
          />
        ) : null}
      </SettingsRow>
    </SettingsSection>
  );
}

// 「软件自带」那一行（需求 0271）：在用的不是它就给「装回软件自带的 x」
function BundledRow(props: {
  readonly bundled: NonNullable<Detail['bundled']>;
  readonly model: DetailHandle;
}): ReactNode {
  const { bundled, model } = props;
  const text = usePluginText();
  return (
    <SettingsRow
      title={formatMessage(text.texts.versionBundled, { version: bundled.version })}
      description={
        bundled.canRestore ? text.texts.versionBundledHint : text.texts.versionBundledInUse
      }
    >
      {bundled.canRestore ? (
        <RowButton
          label={formatMessage(text.texts.restoreBundled, { version: bundled.version })}
          onClick={() => void model.dispatch('restoreBundled', {})}
        />
      ) : null}
    </SettingsRow>
  );
}

function InstalledVersionRows(props: {
  readonly versions: NonNullable<Detail['versions']>;
  readonly model: DetailHandle;
}): ReactNode {
  const { versions, model } = props;
  const text = usePluginText();
  const origin = text.pick(`origin:${versions.origin}`, versions.origin);
  const { previous } = versions;
  return (
    <>
      <SettingsRow
        title={formatMessage(text.texts.versionCurrent, { version: versions.current, origin })}
      />
      {previous === undefined ? (
        <SettingsRow title={text.texts.versionNoPrevious} />
      ) : (
        <SettingsRow title={formatMessage(text.texts.versionPrevious, { version: previous })}>
          {versions.canRollback ? (
            <RowButton
              label={formatMessage(text.texts.rollbackTo, { version: previous })}
              onClick={() => void model.dispatch('rollback', {})}
            />
          ) : null}
        </SettingsRow>
      )}
    </>
  );
}

/** 版本（设置稿第 4.4.6 节第 4 条）：在用、上一个、软件自带、跳过的；没装、软件自带它的只写「怎么装回来」。 */
function VersionsSection(props: {
  readonly detail: Detail;
  readonly model: DetailHandle;
}): ReactNode {
  const { versions, bundled } = props.detail;
  const { model } = props;
  const text = usePluginText();
  if (versions === null && bundled === null) {
    return null;
  }
  const skipped = versions?.skipped;
  return (
    <SettingsSection
      title={versions === null ? text.texts.howToRestore : text.texts.detailVersions}
    >
      {versions === null ? null : <InstalledVersionRows versions={versions} model={model} />}
      {bundled === null ? null : <BundledRow bundled={bundled} model={model} />}
      {skipped === undefined ? null : (
        <SettingsRow title={formatMessage(text.texts.versionSkipped, { version: skipped })} />
      )}
    </SettingsSection>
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

function RequirementRows(props: { readonly lines: readonly RequirementLine[] }): ReactNode {
  const text = usePluginText();
  return (
    <>
      {props.lines.map((line) => (
        <SettingsRow key={rowKey(line.kind, line.name)} title={requirementText(text, line)} />
      ))}
    </>
  );
}

function ChangeList(props: {
  readonly changes: NonNullable<Detail['latest']>['changes'];
}): ReactNode {
  const text = usePluginText();
  if (props.changes.length === 0) {
    return <span className={styles.muted}>{text.texts.noChanges}</span>;
  }
  return (
    <ul className={styles.list}>
      {props.changes.map((change) => (
        <li key={rowKey(change.version, change.commit)}>{change.title}</li>
      ))}
    </ul>
  );
}

function LatestSection(props: { readonly latest: NonNullable<Detail['latest']> }): ReactNode {
  const { latest } = props;
  const text = usePluginText();
  const title = latest.isNew ? text.texts.newVersion : text.texts.latestVersion;
  const blocked =
    latest.blockedBy === undefined ? undefined : (
      <span className={styles.warning}>{text.diagnostic(latest.blockedBy)}</span>
    );
  return (
    <SettingsSection title={formatMessage(title, { version: latest.version })}>
      <SettingsRow
        title={formatMessage(text.texts.published, {
          date: new Date(latest.publishedAt).toLocaleDateString(),
          size: formatMessage(text.texts.sizeKb, { size: latest.sizeKb }),
        })}
        description={blocked}
        detail={<ChangeList changes={latest.changes} />}
      />
      <RequirementRows lines={latest.requirements} />
    </SettingsSection>
  );
}

function RequirementsSection(props: { readonly requirements: Detail['requirements'] }): ReactNode {
  const { requirements } = props;
  const text = usePluginText();
  return (
    <SettingsSection title={text.texts.requirements}>
      <SettingsRow
        title={formatMessage(text.texts.requirementApi, {
          host: requirements.hostApi,
          page: requirements.pageApi,
        })}
      />
      <RequirementRows lines={requirements.lines} />
    </SettingsSection>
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
  const params =
    'count' in line ? { count: line.count } : { names: line.names.join(LIST_SEPARATOR) };
  return formatMessage(text.texts[CONTRIBUTE_KEYS[line.kind]], params);
}

function ContributesSection(props: { readonly detail: Detail }): ReactNode {
  const { contributes, usedBy } = props.detail;
  const text = usePluginText();
  const users = usedBy.map((name) => text.display(name)).join(LIST_SEPARATOR);
  return (
    <SettingsSection title={text.texts.contributesTitle}>
      {contributes.length === 0 ? <SettingsRow title={text.texts.contributesNothing} /> : null}
      {contributes.map((line) => (
        <SettingsRow key={line.kind} title={contributeText(text, line)} />
      ))}
      <SettingsRow
        title={
          users === NOTHING
            ? text.texts.usedByNobody
            : formatMessage(text.texts.usedBy, { names: users })
        }
      />
    </SettingsSection>
  );
}

// 信息那一节的几行：id、类别、作者、主页、许可证、签名，没有的不写
function infoLinesOf(text: Text, detail: Detail): string[] {
  const { id, info } = detail;
  const optional = [
    info.author === undefined
      ? null
      : formatMessage(text.texts.infoAuthor, { author: info.author }),
    info.homepage === undefined
      ? null
      : formatMessage(text.texts.infoHomepage, { homepage: info.homepage }),
    info.license === undefined
      ? null
      : formatMessage(text.texts.infoLicense, { license: info.license }),
  ].filter((line) => line !== null);
  return [
    formatMessage(text.texts.infoId, { id }),
    formatMessage(text.texts.infoKind, { kind: text.texts[`kind:${info.kind}`] }),
    ...optional,
    info.isSigned ? text.texts.signatureOfficial : text.texts.signaturePersonal,
  ];
}

function InfoSection(props: { readonly detail: Detail }): ReactNode {
  const text = usePluginText();
  return (
    <SettingsSection title={text.texts.infoTitle}>
      {infoLinesOf(text, props.detail).map((line) => (
        <SettingsRow key={line} title={line} />
      ))}
    </SettingsSection>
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
  const breaks = uninstall.breaks.map((name) => text.display(name)).join(LIST_SEPARATOR);
  const confirmLabels: Partial<Record<Uninstall['step'], string>> = {
    preparing: text.texts.uninstallPreparing,
    confirming: text.texts.uninstallRunning,
  };
  return (
    <div className={styles.impact}>
      <span>{text.texts.uninstallPlaceholder}</span>
      <span>{text.texts.uninstallSecrets}</span>
      {breaks === NOTHING ? null : (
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
    </div>
  );
}

// 卸载那一行下面展开的：确认那一块；卸完、没做成写结果；没展开什么都没有
function UninstallDetail(props: {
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
  return <UninstallConfirm uninstall={uninstall} model={model} />;
}

/** 最下面（设置稿第 4.4.8 节）：自定义插件「卸载「x」」，点了在原处展开；系统插件一句不能停用、不能卸载。 */
function UninstallSection(props: {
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
  const name = text.display(detail.card.name);
  const isIdle = uninstall.step === 'idle';
  return (
    <SettingsSection>
      <SettingsRow
        title={formatMessage(text.texts.uninstallTitle, { name })}
        description={formatMessage(hint, { version: uninstall.version })}
        detail={isIdle ? undefined : <UninstallDetail uninstall={uninstall} model={model} />}
      >
        {isIdle ? (
          <RowButton
            label={text.texts.uninstallStart}
            onClick={() => void model.dispatch('startUninstall', {})}
          />
        ) : null}
      </SettingsRow>
    </SettingsSection>
  );
}

function DetailBody(props: { readonly detail: Detail; readonly model: DetailHandle }): ReactNode {
  const { detail, model } = props;
  const text = usePluginText();
  return (
    <>
      <StatusSection detail={detail} model={model} />
      <VersionsSection detail={detail} model={model} />
      {detail.latest === null ? null : <LatestSection latest={detail.latest} />}
      <RequirementsSection requirements={detail.requirements} />
      <SettingsSection title={text.texts.capabilitiesTitle}>
        <div className={styles.sectionBody}>
          <TrustLines trust={detail.trust} />
          <CapabilityList capabilities={detail.capabilities} />
        </div>
      </SettingsSection>
      <ContributesSection detail={detail} />
      <InfoSection detail={detail} />
      <UninstallSection detail={detail} model={model} />
    </>
  );
}

/** 一个插件的详情（设置稿第 4.4.6 节）：头、这个插件的提示，下面一节一节都是设置的样子（需求 0271）。 */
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
    <SettingsPane>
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
      <DetailBody detail={detail} model={model} />
    </SettingsPane>
  );
}
