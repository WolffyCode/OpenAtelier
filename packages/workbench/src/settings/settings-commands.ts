import { defineShellCommands } from '@openatelier/sdk';

/** 设置的外壳命令（需求 0048，0264 按主人拆出来）。 */
export const SETTINGS_COMMANDS = defineShellCommands({
  // 只在设置开着时算：画布上的 ⌘F 归有焦点的卡
  searchSettings: {
    title: { 'zh-CN': '在设置里搜索', en: 'Search in settings' },
    layer: 'global',
    keys: ['Meta+F'],
  },
});
