import type { AppChange, AppUpdateState } from '@openatelier/protocol';
import { compareVersions, defineMessages, formatMessage } from '@openatelier/sdk';

/**
 * 软件更新的文案和规则（需求 0227、0288）：浮岛的更新面板、安全模式页的软件一节、设置的「系统 › 关于」，和 Mac 客户端主进程的
 * 应用菜单、「回到上一个版本…」系统对话框。主进程按系统语言取、页面按应用的语言取，说的是同一件事，只留这一份。不带 React：
 * 主进程经 `@openatelier/ui/update-text` 引，依赖门禁守着这个入口不拉进 React。
 */
export const updateMessages = defineMessages({
  'zh-CN': {
    updateButton: '更新',
    updatePanelLabel: '软件更新',
    updateCurrentVersion: '当前版本 {version}',
    updateLastChecked: '上次检查：{time}',
    updateNeverChecked: '还没检查过',
    updateCheckedJustNow: '刚刚',
    updateCheckedMinutesAgo: '{count} 分钟前',
    updateCheckedHoursAgo: '{count} 小时前',
    updateCheckedYesterday: '昨天',
    updateCheckedDaysAgo: '{count} 天前',
    updateCheck: '检查更新',
    updateChecking: '正在检查…',
    updateNotConnected: '还没连上本机后台，查不了更新',
    updateUpToDate: '已经是最新',
    updateCheckFailed: '检查失败：{problem}',
    updateFailed: '更新失败：{problem}',
    updateRetry: '重试',
    updateAvailable: '发现新版本 {version}（{size} MB）',
    updateChanges: '更新内容',
    updateDownload: '更新',
    updateSkip: '跳过这一版',
    updateDownloading: '正在下载更新 · {percent}%',
    updateCancel: '取消',
    updateReady: '更新已下载',
    updateRestartInstall: '重启并安装',
    updateDisabled: '不检查更新：{problem}',
    updateRevealApp: '在访达里显示',
    updateOpenReleases: '去 GitHub 下载',
    updateDismiss: '知道了',
    updateInstalled: '已更新到 {version}',
    updateWithdrawnCurrent: '这个版本已撤回：{reason}',
    updatePrevious: '回到上一个版本 {version}',
    updateGoBack: '回到…',
    updateNoPrevious: '没有留着上一个版本，旧版本可以去 GitHub 下载',
    updateConfirmInstall: '重启并安装到 {version}？',
    updateConfirmSwapBack: '回到 {version}？',
    updateConfirmRestart: '软件会关掉再打开，大约十几秒',
    updateConfirmChats: '正在跑的对话会被打断；对话记录还在，重新打开后能接着聊',
    updateConfirmCanvasCleared: '画布布局会清空（这一版的画布格式变了）',
    updateConfirmRollback: '新版要是起不来，会自动回到 {version}',
    updateConfirmRollbackCleared: '（画布格式变了，退回以后画布也是空的）',
    updateConfirmGoBack: '回到这一版',
    updatePreparing: '正在准备安装…',
    updateDesktopOnly: '只能在 Mac 客户端里装',
    updateConfirmInstallTitle: '重启并安装 {version}',
    updateConfirmSwapBackTitle: '回到 {version}',
    updateInstallRefused: '没能重启并安装：{reason}',
    updateSwapBackRefused: '没能回到上一个版本：{reason}',
    updateDownloadingDetail: '在后台下，关掉设置也照样下',
    updateCheckFailedDetail: '检查失败不能重试，过一会儿再点「检查更新」',
    updateFailedResumeDetail: '什么都没装；重试从 {percent}% 接着下',
    updateFailedDetail: '什么都没装；可以重试',
    updatePreviousDetail: '上一个版本还留着；新版起不来时也会自动回到它',
    updateWithdrawnUpdateDetail: '正在用的照常能用；建议更新到 {version}',
    updateWithdrawnGoBackDetail: '正在用的照常能用；建议回到上一个版本',
    updateWithdrawnDetail: '正在用的照常能用',
    menuCheckForUpdates: '检查更新…',
    menuSwapBack: '回到上一个版本…',
    menuSwapBackRefused: '没能回到上一个版本',
  },
  en: {
    updateButton: 'Update',
    updatePanelLabel: 'Software update',
    updateCurrentVersion: 'Current version {version}',
    updateLastChecked: 'Last checked: {time}',
    updateNeverChecked: 'Not checked yet',
    updateCheckedJustNow: 'just now',
    updateCheckedMinutesAgo: '{count} min ago',
    updateCheckedHoursAgo: '{count} h ago',
    updateCheckedYesterday: 'yesterday',
    updateCheckedDaysAgo: '{count} days ago',
    updateCheck: 'Check for updates',
    updateChecking: 'Checking…',
    updateNotConnected: 'Not connected to the local host yet, so updates can’t be checked',
    updateUpToDate: 'You’re up to date',
    updateCheckFailed: 'Couldn’t check: {problem}',
    updateFailed: 'Update failed: {problem}',
    updateRetry: 'Retry',
    updateAvailable: 'New version {version} ({size} MB)',
    updateChanges: 'What’s new',
    updateDownload: 'Update',
    updateSkip: 'Skip this version',
    updateDownloading: 'Downloading update · {percent}%',
    updateCancel: 'Cancel',
    updateReady: 'Update downloaded',
    updateRestartInstall: 'Restart and install',
    updateDisabled: 'Updates are off: {problem}',
    updateRevealApp: 'Show in Finder',
    updateOpenReleases: 'Download from GitHub',
    updateDismiss: 'OK',
    updateInstalled: 'Updated to {version}',
    updateWithdrawnCurrent: 'This version was withdrawn: {reason}',
    updatePrevious: 'Go back to {version}',
    updateGoBack: 'Go back…',
    updateNoPrevious: 'No previous version is kept — older versions are on GitHub',
    updateConfirmInstall: 'Restart and install {version}?',
    updateConfirmSwapBack: 'Go back to {version}?',
    updateConfirmRestart: 'OpenAtelier will quit and reopen in about ten seconds',
    updateConfirmChats:
      'Running conversations will be interrupted; their history stays and you can pick them up after reopening',
    updateConfirmCanvasCleared:
      'The canvas layout will be cleared (this version changes the canvas format)',
    updateConfirmRollback:
      'If the new version doesn’t start, it goes back to {version} automatically',
    updateConfirmRollbackCleared:
      '(The canvas format changes, so the canvas stays empty after going back)',
    updateConfirmGoBack: 'Go back',
    updatePreparing: 'Preparing to install…',
    updateDesktopOnly: 'Updates can only be installed in the Mac app',
    updateConfirmInstallTitle: 'Restart and install {version}',
    updateConfirmSwapBackTitle: 'Go back to {version}',
    updateInstallRefused: 'Couldn’t restart and install: {reason}',
    updateSwapBackRefused: 'Couldn’t go back to the previous version: {reason}',
    updateDownloadingDetail: 'Downloads in the background, even with Settings closed',
    updateCheckFailedDetail:
      'A failed check can’t be retried — click Check for Updates again later',
    updateFailedResumeDetail: 'Nothing was installed; retrying picks up from {percent}%',
    updateFailedDetail: 'Nothing was installed; you can retry',
    updatePreviousDetail:
      'The previous version is kept; if a new version won’t start, the app goes back to it automatically',
    updateWithdrawnUpdateDetail:
      'The version in use keeps working; updating to {version} is recommended',
    updateWithdrawnGoBackDetail:
      'The version in use keeps working; going back to the previous version is recommended',
    updateWithdrawnDetail: 'The version in use keeps working',
    menuCheckForUpdates: 'Check for Updates…',
    menuSwapBack: 'Go Back to Previous Version…',
    menuSwapBackRefused: 'Couldn’t go back to the previous version',
  },
});

/** 一种语言的软件更新文案。 */
export type UpdateText = ReturnType<typeof updateMessages.pick>;

/** 确认要做哪一件：装下好的新版、回到上一个版本，或者只是重新启动（安全模式页和菜单的重新启动，需求 0267）。 */
export interface ConfirmationInput {
  readonly kind: 'install' | 'swapBack' | 'restart';
  /** 换过去画布布局会不会清空（那一版的画布格式号跟这一版不一样）。 */
  readonly isCanvasCleared: boolean;
  /** 现在用的版本：装新版起不来会自动回到它。 */
  readonly current: string;
}

/**
 * 确认卡和「回到上一个版本…」对话框里的几句话（设计第 9.3 节）：会重启、对话会被打断、画布会不会清空；
 * 装新版再加一句起不来会自动回去。只是重新启动的，就前两句。
 */
export function confirmationLines(text: UpdateText, input: ConfirmationInput): string[] {
  const lines = [text.updateConfirmRestart, text.updateConfirmChats];
  if (input.isCanvasCleared) {
    lines.push(text.updateConfirmCanvasCleared);
  }
  if (input.kind === 'install') {
    lines.push(formatMessage(text.updateConfirmRollback, { version: input.current }));
    if (input.isCanvasCleared) {
      lines.push(text.updateConfirmRollbackCleared);
    }
  }
  return lines;
}

const BYTES_PER_MEGABYTE = 1_000_000;
const PERCENT = 100;

/** 包多大，写成整数 MB。 */
function megabytesOf(bytes: number): string {
  return String(Math.round(bytes / BYTES_PER_MEGABYTE));
}

/** 下到百分之几（往下取整，总数是 0 时写 0）。 */
export function downloadPercentOf(progress: AppUpdateState['progress']): number {
  if (progress === undefined || progress.total === 0) {
    return 0;
  }
  return Math.floor((progress.received / progress.total) * PERCENT);
}

// 每个阶段一句话；空闲、知道有新版或下好了却没带版本时不写
const STATUS_LINES: Readonly<
  Record<AppUpdateState['phase'], (state: AppUpdateState, text: UpdateText) => string | undefined>
> = {
  idle: () => undefined,
  disabled: (state, text) => formatMessage(text.updateDisabled, { problem: state.problem ?? '' }),
  checking: (_state, text) => text.updateChecking,
  upToDate: (_state, text) => text.updateUpToDate,
  available: ({ release }, text) =>
    release === undefined
      ? undefined
      : formatMessage(text.updateAvailable, {
          version: release.version,
          size: megabytesOf(release.size),
        }),
  downloading: ({ progress }, text) =>
    formatMessage(text.updateDownloading, { percent: String(downloadPercentOf(progress)) }),
  ready: ({ release }, text) => (release === undefined ? undefined : text.updateReady),
  // 带着版本是下载、核对失败；不带是检查失败（设计第 7.6 节）
  failed: ({ release, problem = '' }, text) =>
    formatMessage(release === undefined ? text.updateCheckFailed : text.updateFailed, {
      problem,
    }),
  blocked: ({ problem }) => problem ?? '',
};

/**
 * 软件更新此刻的一句话（设计第 9.2 节）：浮岛的更新那一行和安全模式页的「软件」一节都按它写（需求 0267），只有这一张表。
 * 空闲时没有这一句。
 */
export function updateStatusLineOf(state: AppUpdateState, text: UpdateText): string | undefined {
  return STATUS_LINES[state.phase](state, text);
}

/** 新版本的更新内容里，只留「现在用的」之后的那几条（设计第 6.3 节）；版本号认不出的当不在这之后。 */
export function changesSince(current: string, changes: readonly AppChange[]): AppChange[] {
  return changes.filter((change) => {
    try {
      return compareVersions(change.version, current) > 0;
    } catch {
      // 清单里的版本号认不出：不知道它在不在这之后，不列
      return false;
    }
  });
}
