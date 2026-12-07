import { defineMessages } from '@openatelier/sdk';

/** 示例设置页签的文案。 */
export const messages = defineMessages({
  'zh-CN': {
    single: '一张卡',
    saveFailed: '设置没有保存',
    nested: '往右开',
    layout: '自己摆',
    live: '边写边匹配',
    liveDescription: '改了马上看到结果',
    left: '左边',
    top: '右上',
    fragile: '右下',
    breakIt: '弄坏这张卡',
  },
  en: {
    single: 'One card',
    saveFailed: 'Setting was not saved',
    nested: 'Opens to the right',
    layout: 'Own layout',
    live: 'Match while typing',
    liveDescription: 'See the result right away',
    left: 'Left',
    top: 'Top right',
    fragile: 'Bottom right',
    breakIt: 'Break this card',
  },
});
