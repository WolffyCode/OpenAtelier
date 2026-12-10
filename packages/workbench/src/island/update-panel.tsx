import { changesSince, WORKBENCH_STORAGE_VERSION } from '@openatelier/client-core';
import { willClearCanvas, type AppInstallResult, type AppUpdateState } from '@openatelier/protocol';
import { formatMessage, relativeTimeOf, type RelativeTime } from '@openatelier/sdk';
import { Button, useText, type ButtonVariant, type PlaceMenu } from '@openatelier/ui';
import { useRef, useState, type ReactNode, type RefObject } from 'react';
import type { AppUpdateActions, AppUpdateEntry } from '../app-update/app-update-context.ts';
import { confirmationLines, updateMessages, type UpdateText } from '../app-update/update-text.ts';
import { useDismiss } from '../overlay/use-dismiss.ts';
import { useWorkbench } from '../workbench-context.ts';
import type { IslandEdge } from './island-geometry.ts';
import type { InstallRequest } from './use-install-request.ts';
import { usePlacedFromIsland, useShrinkIntoIsland } from './use-island-popover.ts';
import styles from './update-panel.module.css';

const DIALOG_ROLE = 'dialog';
const PLAIN_BUTTON = 'button';
const PROGRESS_ROLE = 'progressbar';
const PRIMARY: ButtonVariant = 'primary';
const NORMAL: ButtonVariant = 'normal';
const BYTES_PER_MEGABYTE = 1_000_000;
const PERCENT = 100;
const NOTICE_SEPARATOR = '；';

type Phase = AppUpdateState['phase'];

/** 确认卡要换到的那一版：装下好的新版，或者回到上一个版本；`canvasFormat` 定画布会不会清空。 */
interface Confirmation {
  readonly kind: 'install' | 'swapBack';
  readonly version: string;
  readonly canvasFormat: number;
}

/** 面板里一行上的一个按钮；`id` 写进 `data-update-action`。 */
interface RowAction {
  readonly id: string;
  readonly label: string;
  readonly variant?: ButtonVariant;
  readonly run: () => void;
}

/** 面板里的一行：一句话（普通、淡、警告色）、可能有进度条、几个按钮；`kind` 写进 `data-update-row`。 */
interface RowContent {
  readonly kind: string;
  readonly message: string;
  readonly tone: 'normal' | 'muted' | 'warning';
  readonly actions: readonly RowAction[];
  readonly percent?: number;
}

/** 算一行要用的。`call` 调 host 的方法，出错交给工作台记下，不往上抛。 */
interface RowContext {
  readonly state: AppUpdateState;
  readonly entry: AppUpdateEntry;
  readonly text: UpdateText;
  /** 调 host 的方法；`failure` 是失败时记进日志的那句话。 */
  readonly call: (failure: string, action: () => Promise<unknown>) => void;
  readonly onConfirm: (confirmation: Confirmation) => void;
}

const TONE_CLASS: Record<RowContent['tone'], string | undefined> = {
  normal: undefined,
  muted: styles.muted,
  warning: styles.warning,
};

function megabytesOf(bytes: number): string {
  return String(Math.round(bytes / BYTES_PER_MEGABYTE));
}

function percentOf(progress: AppUpdateState['progress']): number {
  if (progress === undefined || progress.total === 0) {
    return 0;
  }
  return Math.floor((progress.received / progress.total) * PERCENT);
}

function dismissAction(context: RowContext): RowAction {
  const { text, entry, call } = context;
  return {
    id: 'dismiss',
    label: text.updateDismiss,
    run: () => call('没能关掉这条提示', () => entry.service.dismiss()),
  };
}

function availableRow(context: RowContext): RowContent | null {
  const { state, entry, text, call } = context;
  const { release } = state;
  if (release === undefined) {
    return null;
  }
  return {
    kind: state.phase,
    tone: 'normal',
    message: formatMessage(text.updateAvailable, {
      version: release.version,
      size: megabytesOf(release.size),
    }),
    actions: [
      {
        id: 'download',
        label: text.updateDownload,
        variant: PRIMARY,
        run: () => call('没能开始下载更新', () => entry.service.download()),
      },
      {
        id: 'skip',
        label: text.updateSkip,
        run: () => call('没能跳过这一版', () => entry.service.skip(release.version)),
      },
    ],
  };
}

function downloadingRow(context: RowContext): RowContent {
  const { state, entry, text, call } = context;
  const percent = percentOf(state.progress);
  return {
    kind: state.phase,
    tone: 'normal',
    message: formatMessage(text.updateDownloading, { percent: String(percent) }),
    percent,
    actions: [
      {
        id: 'cancel',
        label: text.updateCancel,
        run: () => call('没能取消下载', () => entry.service.cancelDownload()),
      },
    ],
  };
}

function readyRow(context: RowContext): RowContent | null {
  const { state, text, onConfirm } = context;
  const { release } = state;
  if (release === undefined) {
    return null;
  }
  return {
    kind: state.phase,
    tone: 'normal',
    message: text.updateReady,
    actions: [
      {
        id: 'install',
        label: text.updateRestartInstall,
        variant: PRIMARY,
        run: () =>
          onConfirm({
            kind: 'install',
            version: release.version,
            canvasFormat: release.canvasFormat,
          }),
      },
    ],
  };
}

/** 带着版本是下载、核对失败，能重试；不带是检查失败（设计第 7.6 节），只能关掉。 */
function failedRow(context: RowContext): RowContent {
  const { state, entry, text, call } = context;
  const problem = state.problem ?? '';
  if (state.release === undefined) {
    return {
      kind: state.phase,
      tone: 'warning',
      message: formatMessage(text.updateCheckFailed, { problem }),
      actions: [dismissAction(context)],
    };
  }
  return {
    kind: state.phase,
    tone: 'warning',
    message: formatMessage(text.updateFailed, { problem }),
    actions: [
      {
        id: 'retry',
        label: text.updateRetry,
        run: () => call('没能重新下载更新', () => entry.service.retry()),
      },
    ],
  };
}

/** 位置不对时按是哪一种给按钮：在访达里显示好拖进「应用程序」、去 GitHub 下载；在别的磁盘上只提示。 */
function blockedActionsOf(
  blockedBy: AppUpdateState['blockedBy'],
  actions: AppUpdateActions | undefined,
  text: UpdateText,
): readonly RowAction[] {
  if (actions === undefined) {
    return [];
  }
  if (blockedBy === 'translocated') {
    return [{ id: 'reveal', label: text.updateRevealApp, run: () => actions.revealApp() }];
  }
  if (blockedBy === 'notWritable') {
    return [
      { id: 'releases', label: text.updateOpenReleases, run: () => actions.openReleasesPage() },
    ];
  }
  return [];
}

/** 更新那一行（设计第 9.2 节）：每个状态写一句、给能做的那几个按钮；空闲时没有这一行。 */
const STATUS_ROWS: Record<Phase, (context: RowContext) => RowContent | null> = {
  idle: () => null,
  disabled: ({ state, text }) => ({
    kind: state.phase,
    tone: 'muted',
    message: formatMessage(text.updateDisabled, { problem: state.problem ?? '' }),
    actions: [],
  }),
  checking: ({ state, text }) => ({
    kind: state.phase,
    tone: 'muted',
    message: text.updateChecking,
    actions: [],
  }),
  upToDate: (context) => ({
    kind: context.state.phase,
    tone: 'normal',
    message: context.text.updateUpToDate,
    actions: [dismissAction(context)],
  }),
  available: availableRow,
  downloading: downloadingRow,
  ready: readyRow,
  failed: failedRow,
  blocked: ({ state, entry, text }) => ({
    kind: state.phase,
    tone: 'warning',
    message: state.problem ?? '',
    actions: blockedActionsOf(state.blockedBy, entry.actions, text),
  }),
};

/** 上次换包的结果：装上了写「已更新到」；没成（中止、退回、退回也没成）照换包脚本写的原话，不自己拼。 */
function resultTextOf(
  lastResult: AppInstallResult | undefined,
  text: UpdateText,
): string | undefined {
  if (lastResult === undefined) {
    return undefined;
  }
  if (lastResult.outcome === 'installed') {
    return formatMessage(text.updateInstalled, { version: lastResult.to });
  }
  return lastResult.reason;
}

/** 一次性的提示（已下好的被撤回了）和上次换包的结果，合成一行，关掉（`dismiss`）以后不再出现。 */
function noticeRowOf(context: RowContext): RowContent | null {
  const { state, text } = context;
  const lines = [state.notice, resultTextOf(state.lastResult, text)].filter(
    (line) => line !== undefined,
  );
  if (lines.length === 0) {
    return null;
  }
  const isSwapUnsuccessful =
    state.lastResult !== undefined && state.lastResult.outcome !== 'installed';
  const isWarning = state.notice !== undefined || isSwapUnsuccessful;
  return {
    kind: 'notice',
    tone: isWarning ? 'warning' : 'normal',
    message: lines.join(NOTICE_SEPARATOR),
    actions: [dismissAction(context)],
  };
}

/** 正在用的版本被撤回了：一直显示，直到换了版本。 */
function withdrawnRowOf(context: RowContext): RowContent | null {
  const { withdrawnCurrent } = context.state;
  if (withdrawnCurrent === undefined) {
    return null;
  }
  return {
    kind: 'withdrawn',
    tone: 'warning',
    message: formatMessage(context.text.updateWithdrawnCurrent, {
      reason: withdrawnCurrent.reason,
    }),
    actions: [],
  };
}

/** 没有留着上一个版本：指去 GitHub（浏览器页面里没有打开它的路子，只写一句）。 */
function noPreviousRowOf(context: RowContext): RowContent {
  const { entry, text } = context;
  const { actions } = entry;
  const releasesPage: readonly RowAction[] =
    actions === undefined
      ? []
      : [{ id: 'releases', label: text.updateOpenReleases, run: () => actions.openReleasesPage() }];
  return {
    kind: 'no-previous',
    tone: 'muted',
    message: text.updateNoPrevious,
    actions: releasesPage,
  };
}

/** 最后一行：有「上一个版本」就能回去，没有就指去 GitHub。 */
function previousRowOf(context: RowContext): RowContent {
  const { state, text, onConfirm } = context;
  const { previous } = state;
  if (previous === undefined) {
    return noPreviousRowOf(context);
  }
  return {
    kind: 'previous',
    tone: 'normal',
    message: formatMessage(text.updatePrevious, { version: previous.version }),
    actions: [
      {
        id: 'goBack',
        label: text.updateGoBack,
        run: () =>
          onConfirm({
            kind: 'swapBack',
            version: previous.version,
            canvasFormat: previous.canvasFormat,
          }),
      },
    ],
  };
}

function ActionButton(props: {
  readonly action: RowAction;
  readonly isDisabled?: boolean;
}): ReactNode {
  const { action } = props;
  return (
    <Button
      variant={action.variant ?? NORMAL}
      disabled={props.isDisabled}
      data-update-action={action.id}
      onClick={action.run}
    >
      {action.label}
    </Button>
  );
}

function UpdateRow(props: { readonly row: RowContent | null }): ReactNode {
  const { row } = props;
  if (row === null) {
    return null;
  }
  return (
    <div className={styles.row} data-update-row={row.kind}>
      <span className={TONE_CLASS[row.tone]}>{row.message}</span>
      {row.percent === undefined ? null : (
        <span
          className={styles.progress}
          role={PROGRESS_ROLE}
          aria-valuenow={row.percent}
          aria-valuemin={0}
          aria-valuemax={PERCENT}
        >
          <span
            className={styles.progressFill}
            style={{ transform: `scaleX(${String(row.percent / PERCENT)})` }}
          />
        </span>
      )}
      {row.actions.map((action) => (
        <ActionButton key={action.id} action={action} />
      ))}
    </div>
  );
}

/** 正在查、正在下、不查的时候点不了「检查更新」。 */
const UNCHECKABLE_PHASES: ReadonlySet<Phase> = new Set(['disabled', 'checking', 'downloading']);

/** 上次检查离现在多久，写成「10 分钟前」这样（设计第 9.2 节）。 */
function relativeTextOf(relative: RelativeTime, text: UpdateText): string {
  if (relative.unit === 'justNow') {
    return text.updateCheckedJustNow;
  }
  if (relative.unit === 'yesterday') {
    return text.updateCheckedYesterday;
  }
  const template = {
    minutes: text.updateCheckedMinutesAgo,
    hours: text.updateCheckedHoursAgo,
    days: text.updateCheckedDaysAgo,
  }[relative.unit];
  return formatMessage(template, { count: String(relative.count) });
}

/** 第一行：当前版本、上次检查是什么时候、「检查更新」（正在查、正在下、不查时点不了）。 */
function UpdateHeader(props: { readonly context: RowContext }): ReactNode {
  const { state, entry, text, call } = props.context;
  // 打开面板那一刻的时间：面板开着的那一会儿不跟着走
  const [nowMs] = useState(() => Date.now());
  const lastChecked =
    state.lastCheckedAt === undefined
      ? text.updateNeverChecked
      : formatMessage(text.updateLastChecked, {
          time: relativeTextOf(relativeTimeOf(state.lastCheckedAt, nowMs), text),
        });
  const isCheckable = !UNCHECKABLE_PHASES.has(state.phase);
  const check: RowAction = {
    id: 'check',
    label: text.updateCheck,
    run: () => call('没能检查更新', () => entry.service.check(true)),
  };
  return (
    <div className={styles.header}>
      <div className={styles.headerText}>
        <span className={styles.version}>
          {formatMessage(text.updateCurrentVersion, { version: state.current })}
        </span>
        <span className={styles.muted}>{lastChecked}</span>
      </div>
      <ActionButton action={check} isDisabled={!isCheckable} />
    </div>
  );
}

/** 新版本的更新内容：只列「现在用的」之后的那几条，默认收着。 */
function ChangesList(props: { readonly state: AppUpdateState }): ReactNode {
  const text = useText(updateMessages);
  const [isOpen, setIsOpen] = useState(false);
  const { release } = props.state;
  if (release === undefined) {
    return null;
  }
  const changes = changesSince(props.state.current, release.changes);
  if (changes.length === 0) {
    return null;
  }
  return (
    <div>
      <button
        type={PLAIN_BUTTON}
        className={styles.disclosure}
        aria-expanded={isOpen}
        onClick={() => setIsOpen(!isOpen)}
      >
        {text.updateChanges}
      </button>
      {isOpen ? (
        <ul className={styles.changeList}>
          {changes.map((change) => (
            <li key={change.commit} className={styles.change}>
              <span className={styles.muted}>{change.version}</span>
              <span>{change.title}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/**
 * 确认卡：确认以后交给浮岛那一层去装（`install`），等回话期间写「正在准备安装…」、两个按钮都点不了；装不了的原因写在
 * 面板上面那一行，卡还开着能再点。
 */
function ConfirmCard(props: {
  readonly install: InstallRequest;
  readonly confirmation: Confirmation;
  readonly current: string;
  readonly onCancel: () => void;
}): ReactNode {
  const { confirmation, install } = props;
  const text = useText(updateMessages);
  const isPreparing = install.progress.kind === 'preparing';
  const isInstall = confirmation.kind === 'install';
  const title = formatMessage(isInstall ? text.updateConfirmInstall : text.updateConfirmSwapBack, {
    version: confirmation.version,
  });
  const cancel: RowAction = { id: 'cancel', label: text.updateCancel, run: props.onCancel };
  const go: RowAction = {
    id: 'confirm',
    label: isInstall ? text.updateRestartInstall : text.updateConfirmGoBack,
    variant: PRIMARY,
    run: () => install.start({ kind: confirmation.kind, version: confirmation.version }),
  };
  return (
    <div className={styles.confirm} data-update-confirm={confirmation.kind}>
      <div className={styles.confirmTitle}>{title}</div>
      <ul className={styles.confirmLines}>
        {confirmationLines(text, {
          kind: confirmation.kind,
          isCanvasCleared: willClearCanvas(confirmation.canvasFormat, WORKBENCH_STORAGE_VERSION),
          current: props.current,
        }).map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      {isPreparing ? <div className={styles.muted}>{text.updatePreparing}</div> : null}
      <div className={styles.confirmButtons}>
        <ActionButton action={cancel} isDisabled={isPreparing} />
        <ActionButton action={go} isDisabled={isPreparing} />
      </div>
    </div>
  );
}

/** 装不了、退不回的原因：关了面板再开也还在，看过点「知道了」才拿掉。 */
function refusalRowOf(install: InstallRequest, text: UpdateText): RowContent | null {
  const { progress } = install;
  if (progress.kind !== 'refused') {
    return null;
  }
  return {
    kind: 'refused',
    tone: 'warning',
    message: progress.reason,
    actions: [{ id: 'dismissRefusal', label: text.updateDismiss, run: install.clearRefusal }],
  };
}

/** 确认卡要换到的那一版还在不在：已下好的被撤回、上一个版本没了，卡就收起来，不停在旧版本上。 */
function isStillOffered(confirmation: Confirmation, state: AppUpdateState): boolean {
  if (confirmation.kind === 'install') {
    return state.phase === 'ready' && state.release?.version === confirmation.version;
  }
  return state.previous?.version === confirmation.version;
}

function UpdatePanelBody(props: {
  readonly entry: AppUpdateEntry;
  readonly state: AppUpdateState;
  readonly install: InstallRequest;
}): ReactNode {
  const { entry, state, install } = props;
  const text = useText(updateMessages);
  const { runtime } = useWorkbench();
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const context: RowContext = {
    state,
    entry,
    text,
    call: (failure, action) => {
      action().catch((error: unknown) => runtime.reportError(failure, error));
    },
    onConfirm: setConfirmation,
  };
  // 那一版不再提供就把确认卡关掉（在画的时候改，不等 effect）：只藏起来的话，同一版以后又回到已下好，卡会自己冒出来
  const isStale = confirmation !== null && !isStillOffered(confirmation, state);
  if (isStale) {
    setConfirmation(null);
  }
  const shownConfirmation = isStale ? null : confirmation;
  return (
    <>
      <UpdateHeader context={context} />
      <UpdateRow row={refusalRowOf(install, text)} />
      <UpdateRow row={withdrawnRowOf(context)} />
      <UpdateRow row={noticeRowOf(context)} />
      <UpdateRow row={STATUS_ROWS[state.phase](context)} />
      <ChangesList state={state} />
      <UpdateRow row={previousRowOf(context)} />
      {shownConfirmation === null ? null : (
        <ConfirmCard
          key={shownConfirmation.version}
          install={install}
          confirmation={shownConfirmation}
          current={state.current}
          onCancel={() => setConfirmation(null)}
        />
      )}
    </>
  );
}

/**
 * 「更新」面板（需求 0227，设计第 9.2、9.3 节）：从浮岛的更新按钮弹出。第一行当前版本、上次检查、「检查更新」；
 * 撤回提示和一次性的提示；更新那一行按状态；更新内容；回到上一个版本；点了「重启并安装」「回到…」在面板里展开确认卡。
 * Esc 或点别处收起；还没连上本机 host（没有状态）时只写这一句。
 */
export function UpdatePanel(props: {
  readonly entry: AppUpdateEntry;
  readonly state: AppUpdateState | undefined;
  readonly install: InstallRequest;
  readonly edge: IslandEdge;
  readonly place: PlaceMenu;
  readonly openerRef: RefObject<HTMLElement | null>;
  readonly isClosing: boolean;
  readonly onClose: () => void;
  readonly onExited: () => void;
}): ReactNode {
  const { state } = props;
  const text = useText(updateMessages);
  const panelRef = useRef<HTMLDivElement>(null);
  const position = usePlacedFromIsland(panelRef, props);
  useShrinkIntoIsland(panelRef, props);
  useDismiss(panelRef, props.onClose, props.openerRef);
  return (
    <div
      ref={panelRef}
      role={DIALOG_ROLE}
      aria-label={text.updatePanelLabel}
      className={styles.panel}
      style={position}
      data-island-edge={props.edge}
      data-update-panel
    >
      {state === undefined ? (
        <div className={styles.muted}>{text.updateNotConnected}</div>
      ) : (
        <UpdatePanelBody entry={props.entry} state={state} install={props.install} />
      )}
    </div>
  );
}
