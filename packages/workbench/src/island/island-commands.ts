import { defineShellCommands } from '@openatelier/sdk';

/** 浮岛的外壳命令（需求 0195，0264 按主人拆出来）。 */
export const ISLAND_COMMANDS = defineShellCommands({
  // 照 Figma 藏界面的键；收起来留一个圆点能点回来，照 tldraw 专注模式（需求 0195）
  hideOverlays: {
    title: {
      'zh-CN': '藏起浮层，再按一次回来',
      en: 'Hide overlays, press again to bring them back',
    },
    layer: 'global',
    keys: ['Meta+\\'],
  },
});
