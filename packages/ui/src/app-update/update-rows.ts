import type { AppInstallResult, AppUpdateState } from '@openatelier/protocol';
import { formatMessage, relativeTimeOf, type RelativeTime } from '@openatelier/sdk';
import { downloadPercentOf, updateStatusLineOf, type UpdateText } from './update-text.ts';

// 软件更新那一节有哪几行、每行写什么、给哪几个按钮（需求 0227、0288，设计第 9.2 节）：浮岛的更新面板和设置的「系统 › 关于」
// 都照这一份画。按钮只给 id、文案和主次，按了做什么由画的一方按 id 接（浮岛调入口，「关于」调门面）

/** 一行上能有的按钮；画的时候写进 `data-update-action`。 */
export type UpdateActionId =
  | 'dismiss'
  | 'download'
  | 'skip'
  | 'cancel'
  | 'install'
  | 'retry'
  | 'reveal'
  | 'releases'
  | 'goBack';

/** 一行上的一个按钮。 */
export interface UpdateRowAction {
  readonly id: UpdateActionId;
  readonly label: string;
  readonly isPrimary: boolean;
}

/** 一句话的样子：普通、淡、警告色。 */
export type UpdateRowTone = 'normal' | 'muted' | 'warning';

/**
 * 一行：一句话、可能有进度条（百分之几）、几个按钮；`kind` 画的时候写进 `data-update-row`。`detail` 是下面那句淡的副句
 * （设置稿第 4.5 节，「关于」画；浮岛地方小，不画）。
 */
export interface UpdateRow {
  readonly kind: string;
  readonly tone: UpdateRowTone;
  readonly message: string;
  readonly detail?: string;
  readonly actions: readonly UpdateRowAction[];
  readonly percent?: number;
}

/**
 * 软件更新那一节从上到下的几行（更新内容画在 `status` 和 `previous` 之间）：正在用的版本被撤回、一次性提示和上次换包的结果、
 * 按状态的那一行（空闲时没有）、回到上一个版本或者去 GitHub 下载。
 */
export interface UpdateRows {
  readonly withdrawn: UpdateRow | null;
  readonly notice: UpdateRow | null;
  readonly status: UpdateRow | null;
  readonly previous: UpdateRow;
}

/** 排行要的：此刻的状态、文案，这个窗口能不能装（Mac 客户端里能；在访达中显示、去 GitHub 下载也只有它做得了）。 */
interface RowInput {
  readonly state: AppUpdateState;
  readonly text: UpdateText;
  readonly canInstall: boolean;
}

type Phase = AppUpdateState['phase'];

const NOTICE_SEPARATOR = '；';
const NO_ACTIONS: readonly UpdateRowAction[] = [];

function actionOf(id: UpdateActionId, label: string, isPrimary = false): UpdateRowAction {
  return { id, label, isPrimary };
}

function statusRow(
  { state, text }: RowInput,
  tone: UpdateRowTone,
  actions: readonly UpdateRowAction[],
): UpdateRow {
  return { kind: state.phase, tone, message: updateStatusLineOf(state, text) ?? '', actions };
}

/** 位置不对时按是哪一种给按钮：在访达里显示好拖进「应用程序」、去 GitHub 下载；在别的磁盘上只提示。 */
function blockedActionsOf({ state, text, canInstall }: RowInput): readonly UpdateRowAction[] {
  if (!canInstall) {
    return NO_ACTIONS;
  }
  if (state.blockedBy === 'translocated') {
    return [actionOf('reveal', text.updateRevealApp)];
  }
  if (state.blockedBy === 'notWritable') {
    return [actionOf('releases', text.updateOpenReleases)];
  }
  return NO_ACTIONS;
}

/** 下载、核对失败的副句：下过一部分就写从百分之几接着下。 */
function failedDetailOf(state: AppUpdateState, text: UpdateText): string {
  const percent = downloadPercentOf(state.progress);
  if (percent === 0) {
    return text.updateFailedDetail;
  }
  return formatMessage(text.updateFailedResumeDetail, { percent: String(percent) });
}

/** 带着版本是下载、核对失败，能重试；不带是检查失败（设计第 7.6 节），只能关掉。 */
function failedRow(input: RowInput): UpdateRow {
  const { state, text } = input;
  if (state.release === undefined) {
    return {
      ...statusRow(input, 'warning', [actionOf('dismiss', text.updateDismiss)]),
      detail: text.updateCheckFailedDetail,
    };
  }
  return {
    ...statusRow(input, 'warning', [actionOf('retry', text.updateRetry)]),
    detail: failedDetailOf(state, text),
  };
}

/** 按状态的那一行（设计第 9.2 节）：每个状态写一句、给能做的那几个按钮；空闲时、知道有新版却没带版本时没有。 */
const STATUS_ROWS: Readonly<Record<Phase, (input: RowInput) => UpdateRow | null>> = {
  idle: () => null,
  disabled: (input) => statusRow(input, 'muted', NO_ACTIONS),
  checking: (input) => statusRow(input, 'muted', NO_ACTIONS),
  upToDate: (input) => statusRow(input, 'normal', [actionOf('dismiss', input.text.updateDismiss)]),
  available: (input) =>
    input.state.release === undefined
      ? null
      : statusRow(input, 'normal', [
          actionOf('download', input.text.updateDownload, true),
          actionOf('skip', input.text.updateSkip),
        ]),
  downloading: (input) => ({
    ...statusRow(input, 'normal', [actionOf('cancel', input.text.updateCancel)]),
    percent: downloadPercentOf(input.state.progress),
    detail: input.text.updateDownloadingDetail,
  }),
  ready: (input) =>
    input.state.release === undefined
      ? null
      : statusRow(input, 'normal', [actionOf('install', input.text.updateRestartInstall, true)]),
  failed: failedRow,
  blocked: (input) => statusRow(input, 'warning', blockedActionsOf(input)),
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
function noticeRowOf({ state, text }: RowInput): UpdateRow | null {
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
    actions: [actionOf('dismiss', text.updateDismiss)],
  };
}

/** 正在用的版本被撤回了，副句建议怎么办：有新版本就更新，没有但留着上一个就回去。 */
function withdrawnDetailOf(state: AppUpdateState, text: UpdateText): string {
  if (state.release !== undefined) {
    return formatMessage(text.updateWithdrawnUpdateDetail, { version: state.release.version });
  }
  return state.previous === undefined
    ? text.updateWithdrawnDetail
    : text.updateWithdrawnGoBackDetail;
}

/** 正在用的版本被撤回了：一直显示，直到换了版本。 */
function withdrawnRowOf({ state, text }: RowInput): UpdateRow | null {
  const { withdrawnCurrent } = state;
  if (withdrawnCurrent === undefined) {
    return null;
  }
  return {
    kind: 'withdrawn',
    tone: 'warning',
    message: formatMessage(text.updateWithdrawnCurrent, { reason: withdrawnCurrent.reason }),
    detail: withdrawnDetailOf(state, text),
    actions: NO_ACTIONS,
  };
}

/** 最后一行：有「上一个版本」就能回去；没有就指去 GitHub（浏览器页面里没有打开它的路子，只写一句）。 */
function previousRowOf({ state, text, canInstall }: RowInput): UpdateRow {
  const { previous } = state;
  if (previous === undefined) {
    return {
      kind: 'no-previous',
      tone: 'muted',
      message: text.updateNoPrevious,
      actions: canInstall ? [actionOf('releases', text.updateOpenReleases)] : NO_ACTIONS,
    };
  }
  return {
    kind: 'previous',
    tone: 'normal',
    message: formatMessage(text.updatePrevious, { version: previous.version }),
    detail: text.updatePreviousDetail,
    actions: [actionOf('goBack', text.updateGoBack)],
  };
}

/** 软件更新那一节的几行，见 {@link UpdateRows}。 */
export function updateRowsOf(input: RowInput): UpdateRows {
  return {
    withdrawn: withdrawnRowOf(input),
    notice: noticeRowOf(input),
    status: STATUS_ROWS[input.state.phase](input),
    previous: previousRowOf(input),
  };
}

/** 正在查、正在下、不查的时候点不了「检查更新」。 */
const UNCHECKABLE_PHASES: ReadonlySet<Phase> = new Set(['disabled', 'checking', 'downloading']);

/** 此刻能不能点「检查更新」。 */
export function isCheckAllowed(state: AppUpdateState): boolean {
  return !UNCHECKABLE_PHASES.has(state.phase);
}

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

/** 「上次检查：10 分钟前」，没查过写「还没检查过」；`nowMs` 是画的一方定的「此刻」。 */
export function lastCheckedTextOf(state: AppUpdateState, text: UpdateText, nowMs: number): string {
  if (state.lastCheckedAt === undefined) {
    return text.updateNeverChecked;
  }
  return formatMessage(text.updateLastChecked, {
    time: relativeTextOf(relativeTimeOf(state.lastCheckedAt, nowMs), text),
  });
}
