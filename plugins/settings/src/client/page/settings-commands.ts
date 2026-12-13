import { defineShellCommands } from '@openatelier/sdk';

/** 设置的外壳命令（需求 0048、0270，0264 按主人拆出来）：只在设置挂着时登记，不进应用菜单。 */
export const SETTINGS_COMMANDS = defineShellCommands({
  // 只在设置开着时算：画布上的 ⌘F 归有焦点的卡
  searchSettings: {
    title: { 'zh-CN': '在设置里搜索', en: 'Search in settings' },
    layer: 'global',
    keys: ['Meta+F'],
  },
  // 设置开着时 ⌘[ 是回上一层；关着时画布的「上一张卡」照旧（画布的键在设置开着时由内核截下）
  settingsBack: {
    title: { 'zh-CN': '在设置里回上一层', en: 'Back one level in settings' },
    layer: 'global',
    keys: ['Meta+['],
  },
});
