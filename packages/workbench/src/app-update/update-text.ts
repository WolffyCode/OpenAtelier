import { defineMessages, formatMessage } from '@openatelier/sdk';

/**
 * 软件更新的文案（需求 0227）：浮岛的更新面板、确认卡，和 Mac 客户端主进程的应用菜单、「回到上一个版本…」系统对话框。
 * 主进程按系统语言取、页面按应用的语言取，说的是同一件事，只留这一份；不带 React，主进程经
 * `@openatelier/workbench/update-text` 引。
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
    menuCheckForUpdates: 'Check for Updates…',
    menuSwapBack: 'Go Back to Previous Version…',
    menuSwapBackRefused: 'Couldn’t go back to the previous version',
  },
});

/** 一种语言的软件更新文案。 */
export type UpdateText = ReturnType<typeof updateMessages.pick>;

/** 确认要换到哪一版：装下好的新版，或者回到上一个版本。 */
export interface ConfirmationInput {
  readonly kind: 'install' | 'swapBack';
  /** 换过去画布布局会不会清空（那一版的画布格式号跟这一版不一样）。 */
  readonly isCanvasCleared: boolean;
  /** 现在用的版本：装新版起不来会自动回到它。 */
  readonly current: string;
}

/**
 * 确认卡和「回到上一个版本…」对话框里的几句话（设计第 9.3 节）：会重启、对话会被打断、画布会不会清空；
 * 装新版再加一句起不来会自动回去。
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
