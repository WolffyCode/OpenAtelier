import { defineMessages } from '@openatelier/sdk';

/** 夹具设置页签的文案。 */
export const messages = defineMessages({
  'zh-CN': {
    single: '一张卡',
    nested: '往右开',
    layout: '自己摆',
    live: '测试开关',
    left: '左边',
    top: '右上',
    fragile: '右下',
    breakIt: '弄坏这张卡',
  },
  en: {
    single: 'One card',
    nested: 'Opens to the right',
    layout: 'Own layout',
    live: 'Test toggle',
    left: 'Left',
    top: 'Top right',
    fragile: 'Bottom right',
    breakIt: 'Break this card',
  },
});
