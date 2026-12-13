import { formatMessage, type ModelHandleOf } from '@openatelier/sdk';
import {
  Button,
  changesSince,
  confirmationLines,
  isCheckAllowed,
  lastCheckedTextOf,
  SettingsNotice,
  SettingsPane,
  SettingsPanel,
  SettingsRow,
  SettingsTitle,
  updateMessages,
  UpdateProgressBar,
  updateRowsOf,
  useModelState,
  useText,
  VersionTag,
  type UpdateActionId,
  type UpdateRow,
  type ViewProps,
} from '@openatelier/ui';
import { useState, type ReactNode } from 'react';
import { messages } from '../messages.ts';
import {
  ABOUT_ROWS,
  type createAboutConfirmModel,
  type createAboutModel,
} from '../models/about.ts';
import { revealCountOf } from '../models/revealed-row.ts';
import styles from './about-view.module.css';

type AboutHandle = ModelHandleOf<ReturnType<typeof createAboutModel>>;
type ConfirmHandle = ModelHandleOf<ReturnType<typeof createAboutConfirmModel>>;

const PRIMARY = 'primary';
const NORMAL = 'normal';
const WARNING = 'warning';
const CHECK_ACTION = 'check';
const CONFIRM_ACTION = 'confirm';
// 换掉正在用的软件的两个按钮：浏览器页面里灰着
const SWAP_ACTIONS: ReadonlySet<UpdateActionId> = new Set(['install', 'goBack']);

/** 行里的按钮按 id 发给模型（有哪几行、给哪几个按钮照 ui 的 `updateRowsOf`）。 */
function dispatchAction(model: AboutHandle, id: UpdateActionId): void {
  const dispatches: Record<UpdateActionId, () => Promise<unknown>> = {
    dismiss: () => model.dispatch('dismiss', {}),
    download: () => model.dispatch('download', {}),
    skip: () => model.dispatch('skip', {}),
    cancel: () => model.dispatch('cancelDownload', {}),
    retry: () => model.dispatch('retry', {}),
    install: () => model.dispatch('confirm', { kind: 'install' }),
    goBack: () => model.dispatch('confirm', { kind: 'swapBack' }),
    reveal: () => model.dispatch('revealApp', {}),
    releases: () => model.dispatch('openReleases', {}),
  };
  void dispatches[id]();
}

function RowView(props: {
  readonly row: UpdateRow | null;
  readonly model: AboutHandle;
  readonly canInstall: boolean;
}): ReactNode {
  const { row, model, canInstall } = props;
  if (row === null) {
    return null;
  }
  const toneClass = row.tone === 'normal' ? undefined : styles[row.tone];
  return (
    <div className={styles.updateRow} data-update-row={row.kind}>
      <span className={[styles.message, toneClass].filter(Boolean).join(' ')}>
        {row.message}
        {row.detail === undefined ? null : <small className={styles.detail}>{row.detail}</small>}
      </span>
      {row.percent === undefined ? null : (
        <UpdateProgressBar percent={row.percent} className={styles.progress} />
      )}
      {row.actions.map((action) => (
        <Button
          key={action.id}
          variant={action.isPrimary ? PRIMARY : NORMAL}
          disabled={SWAP_ACTIONS.has(action.id) && !canInstall}
          data-update-action={action.id}
          onClick={() => dispatchAction(model, action.id)}
        >
          {action.label}
        </Button>
      ))}
    </div>
  );
}

/** 主进程拒了装、退回：「没能重启并安装：<原因>」「没能回到上一个版本：<原因>」。 */
function refusalTextOf(
  text: ReturnType<typeof updateMessages.pick>,
  refusal: { readonly target: 'install' | 'swapBack'; readonly reason: string },
): string {
  const template =
    refusal.target === 'install' ? text.updateInstallRefused : text.updateSwapBackRefused;
  return formatMessage(template, { reason: refusal.reason });
}

/** 「软件更新」一节（设置稿第 4.5 节）：上次检查、检查更新，按 ui 的规则排的几行，新版本的更新内容。 */
function SoftwareUpdate(props: { readonly model: AboutHandle }): ReactNode {
  const { model } = props;
  const { update, canInstall, install, failure, revealed } = useModelState(model);
  const text = useText(messages);
  const updateText = useText(updateMessages);
  // 打开这一页那一刻的时间：页开着的那一会儿不跟着走
  const [nowMs] = useState(() => Date.now());
  const { state } = update;
  if (state === undefined) {
    return (
      <SettingsPanel title={text.softwareUpdate}>
        <div className={styles.muted}>{updateText.updateNotConnected}</div>
      </SettingsPanel>
    );
  }
  const rows = updateRowsOf({ state, text: updateText, canInstall });
  const changes =
    state.release === undefined ? [] : changesSince(state.current, state.release.changes);
  return (
    <SettingsPanel title={text.softwareUpdate}>
      <SettingsRow
        title={formatMessage(updateText.updateCurrentVersion, { version: state.current })}
        description={lastCheckedTextOf(state, updateText, nowMs)}
        revealCount={revealCountOf(revealed, ABOUT_ROWS.update)}
      >
        <Button
          disabled={!isCheckAllowed(state)}
          data-update-action={CHECK_ACTION}
          onClick={() => void model.dispatch('check', {})}
        >
          {updateText.updateCheck}
        </Button>
      </SettingsRow>
      {install.kind === 'refused' ? (
        <SettingsNotice tone={WARNING} text={refusalTextOf(updateText, install)}>
          <Button onClick={() => void model.dispatch('dismissRefusal', {})}>
            {updateText.updateDismiss}
          </Button>
        </SettingsNotice>
      ) : null}
      {failure === null ? null : <SettingsNotice tone={WARNING} text={failure} />}
      {canInstall ? null : <div className={styles.muted}>{updateText.updateDesktopOnly}</div>}
      <RowView row={rows.withdrawn} model={model} canInstall={canInstall} />
      <RowView row={rows.notice} model={model} canInstall={canInstall} />
      <RowView row={rows.status} model={model} canInstall={canInstall} />
      {changes.length === 0 ? null : (
        <ul className={styles.changes}>
          {changes.map((change) => (
            <li key={change.commit}>{change.title}</li>
          ))}
        </ul>
      )}
      <RowView row={rows.previous} model={model} canInstall={canInstall} />
    </SettingsPanel>
  );
}

// 本机 host 报了它还认最老第几级才写，没报只写现在这一级（需求 0111）
function apiLevelText(
  text: ReturnType<typeof messages.pick>,
  state: { readonly api: number; readonly minApi: number | null },
): string {
  if (state.minApi === null) {
    return formatMessage(text.apiLevelNow, { level: state.api });
  }
  return formatMessage(text.apiLevelWithMin, { level: state.api, min: state.minApi });
}

/** 头：版本和通道、插件接口级别、构建（本机开发构建才有）、许可证，「拷贝版本信息」。 */
function AboutHeader(props: { readonly model: AboutHandle }): ReactNode {
  const state = useModelState(props.model);
  const text = useText(messages);
  const { version, channel, build, license, revealed } = state;
  return (
    <SettingsPanel title={text.about}>
      <SettingsRow
        title={text.version}
        description={text.versionDescription}
        revealCount={revealCountOf(revealed, ABOUT_ROWS.version)}
      >
        <VersionTag version={version} appChannel={channel} />
        <Button onClick={() => void props.model.dispatch('copyVersion', {})}>
          {text.copyVersionInfo}
        </Button>
      </SettingsRow>
      <SettingsRow
        title={text.pluginApiLevel}
        description={text.pluginApiLevelDescription}
        revealCount={revealCountOf(revealed, ABOUT_ROWS.api)}
      >
        {apiLevelText(text, state)}
      </SettingsRow>
      {build === null ? null : (
        <SettingsRow
          title={text.build}
          description={text.buildDescription}
          revealCount={revealCountOf(revealed, ABOUT_ROWS.build)}
        >
          {build}
        </SettingsRow>
      )}
      <SettingsRow
        title={text.license}
        description={text.licenseDescription}
        revealCount={revealCountOf(revealed, ABOUT_ROWS.license)}
      >
        {license}
      </SettingsRow>
    </SettingsPanel>
  );
}

/** 「系统 › 关于」（需求 0288）：头和「软件更新」一节。 */
export function AboutView(props: ViewProps<AboutHandle>): ReactNode {
  const text = useText(messages);
  return (
    <SettingsPane>
      <SettingsTitle title={text.about} />
      <AboutHeader model={props.model} />
      <SoftwareUpdate model={props.model} />
    </SettingsPane>
  );
}

/** 「重启并安装…」「回到…」往下开的确认那一层：几句话，底部「取消」「重启并安装」贴底。 */
export function AboutConfirmView(props: ViewProps<ConfirmHandle>): ReactNode {
  const { model } = props;
  const { target, current, isCanvasCleared, install } = useModelState(model);
  const text = useText(updateMessages);
  const isInstall = target.kind === 'install';
  const isPreparing = install.kind === 'preparing';
  const title = formatMessage(isInstall ? text.updateConfirmInstall : text.updateConfirmSwapBack, {
    version: target.version,
  });
  return (
    <SettingsPane>
      <SettingsTitle title={title} />
      <div data-update-confirm={target.kind}>
        <ul className={styles.confirmLines}>
          {confirmationLines(text, { kind: target.kind, isCanvasCleared, current }).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        {isPreparing ? <div className={styles.muted}>{text.updatePreparing}</div> : null}
        <div className={styles.footer}>
          <Button disabled={isPreparing} onClick={() => void model.dispatch('cancel', {})}>
            {text.updateCancel}
          </Button>
          <Button
            variant={PRIMARY}
            disabled={isPreparing}
            data-update-action={CONFIRM_ACTION}
            onClick={() => void model.dispatch('go', {})}
          >
            {isInstall ? text.updateRestartInstall : text.updateConfirmGoBack}
          </Button>
        </div>
      </div>
    </SettingsPane>
  );
}
