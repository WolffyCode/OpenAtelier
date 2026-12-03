import { defineMessages } from '@openatelier/sdk';

/** 示例卡片的界面文案。 */
export const messages = defineMessages({
  'zh-CN': {
    note: '便签',
    notePlaceholder: '写点什么…',
    save: '保存',
    counter: '计数器',
    increment: '加一',
    decrement: '减一',
    reset: '清零',
    faulty: '出错卡',
    faultyHint: '点下面的按钮，让这张卡的某一部分出错：',
    breakView: '视图出错',
    breakTitle: '标题出错',
    breakIcon: '图标出错',
    breakDirty: '未保存标记出错',
    breakActivate: '暂停和恢复出错',
    broken: '建不起来的卡',
  },
  en: {
    note: 'Note',
    notePlaceholder: 'Write something…',
    save: 'Save',
    counter: 'Counter',
    increment: 'Increment',
    decrement: 'Decrement',
    reset: 'Reset',
    faulty: 'Faulty card',
    faultyHint: 'Use the buttons below to break one part of this card:',
    breakView: 'Break the view',
    breakTitle: 'Break the title',
    breakIcon: 'Break the icon',
    breakDirty: 'Break the unsaved marker',
    breakActivate: 'Break pause and resume',
    broken: 'Card that fails to load',
  },
});
