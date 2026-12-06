import { defineMessages } from '@openatelier/sdk';

/** 系统的两个设置页签的文案（需求 0048）。 */
export const messages = defineMessages({
  'zh-CN': {
    general: '通用',
    about: '关于',
    version: '版本',
    unreleased: '开发版',
    license: '许可证',
    shortcuts: '快捷键',
    unused: '不用',
    activeEverywhere: '在哪都有效',
    activeWhenFocused: '「{name}」有焦点时有效',
    activeWhenOpen: '「{name}」开着时有效',
    groupGone: '这里现在没有快捷键',
  },
  en: {
    general: 'General',
    about: 'About',
    version: 'Version',
    unreleased: 'Development build',
    license: 'License',
    shortcuts: 'Shortcuts',
    unused: 'Not set',
    activeEverywhere: 'Works everywhere',
    activeWhenFocused: 'Works when “{name}” has focus',
    activeWhenOpen: 'Works when “{name}” is open',
    groupGone: 'No shortcuts here right now',
  },
});
