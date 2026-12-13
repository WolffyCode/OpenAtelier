import { defineMessages } from '@openatelier/sdk';

// 设置零件自己的字（需求 0287）：恢复默认、拷贝配置项名、数字加减。参数用 `{名字}` 填
export const settingsPartMessages = defineMessages({
  'zh-CN': {
    resetDefault: '恢复默认',
    resetDefaultTo: '恢复默认：{value}',
    resetAll: '全部恢复默认',
    copyKey: '拷贝配置项名',
    copyKeyHint: '配置项 {key}，点一下拷贝',
    smaller: '减少',
    larger: '增加',
  },
  en: {
    resetDefault: 'Restore default',
    resetDefaultTo: 'Restore default: {value}',
    resetAll: 'Restore all defaults',
    copyKey: 'Copy setting name',
    copyKeyHint: 'Setting {key}. Click to copy',
    smaller: 'Decrease',
    larger: 'Increase',
  },
});
