import { defineShellCommands, TOGGLE_SETTINGS_COMMAND } from '@openatelier/sdk';

/**
 * 内核留下的两条外壳命令（需求 0025、0048，0264 按主人拆出来）：打开设置（声明在 sdk，设置也要读它的键，需求 0300），⌃⌘F 全屏
 * 照 macOS 和 openidea、⌘↩ 照 iTerm2。全屏由窗口处理：Mac 客户端主进程在页面之前截下它，浏览器页面由 apps/web 处理。
 */
export const KERNEL_COMMANDS = defineShellCommands({
  openSettings: TOGGLE_SETTINGS_COMMAND,
  toggleFullScreen: {
    title: { 'zh-CN': '全屏', en: 'Full screen' },
    layer: 'global',
    keys: ['Meta+Enter', 'Meta+Ctrl+F'],
    isCaughtByWindow: true,
  },
});
