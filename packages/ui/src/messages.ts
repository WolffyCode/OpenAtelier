import { defineMessages } from '@openatelier/sdk';

/** 共用组件自己的界面文案。 */
export const messages = defineMessages({
  'zh-CN': {
    rendererFailed: '{failed} 出错了，已换用 {next} 显示',
    rendererFailedRaw: '{failed} 出错了，已换成原样显示',
    copy: '复制',
    copied: '已复制',
  },
  en: {
    rendererFailed: '{failed} failed; showing it with {next} instead',
    rendererFailedRaw: '{failed} failed; showing the raw data instead',
    copy: 'Copy',
    copied: 'Copied',
  },
});
