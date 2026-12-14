import { defineShellCommands } from '@openatelier/sdk';

/**
 * 内核留下的两条外壳命令（需求 0025、0048，0264 按主人拆出来）：⌘, 打开设置照 macOS，⌃⌘F 全屏照 macOS 和 openidea、⌘↩ 照
 * iTerm2。全屏由窗口处理：Mac 客户端主进程在页面之前截下它，浏览器页面由 apps/web 处理。
 */
export const KERNEL_COMMANDS = defineShellCommands({
  openSettings: {
    title: { 'zh-CN': '打开设置，再按一次回来', en: 'Open settings, press again to go back' },
    layer: 'global',
    keys: ['Meta+,'],
  },
  toggleFullScreen: {
    title: { 'zh-CN': '全屏', en: 'Full screen' },
    layer: 'global',
    keys: ['Meta+Enter', 'Meta+Ctrl+F'],
    isCaughtByWindow: true,
  },
});
