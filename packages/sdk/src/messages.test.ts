import { expect, test } from 'vitest';
import { defineMessages, formatLocalizedMessage } from './messages.ts';

// 带参数的「待翻译的文字」（0288 一审 S3）：每种语言都填上，交给外壳按当时的语言取
test('每种语言都填上参数；没给的占位符原样留着', () => {
  const messages = defineMessages({
    'zh-CN': { title: '重启并安装 {version}{missing}' },
    en: { title: 'Restart and install {version}{missing}' },
  });
  expect(formatLocalizedMessage(messages.ref('title'), { version: '1.2.1' })).toEqual({
    'zh-CN': '重启并安装 1.2.1{missing}',
    en: 'Restart and install 1.2.1{missing}',
  });
});
