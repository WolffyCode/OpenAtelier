import { PLUGIN_DIAGNOSTIC_CODES } from '@openatelier/sdk';
import { expect, test } from 'vitest';
import { diagnosticMessages, diagnosticTextOf } from './diagnostic-text.ts';

test('sdk 诊断码表里的每个码都有一句话（中英都有）：码表新加的码要跟着加', () => {
  for (const locale of ['zh-CN', 'en'] as const) {
    const texts: Readonly<Record<string, string>> = diagnosticMessages.pick(locale);
    const missing = PLUGIN_DIAGNOSTIC_CODES.filter((code) => texts[code] === undefined);
    expect({ locale, missing }).toEqual({ locale, missing: [] });
  }
});

test('写成一句话：按文案填参数，原因码再查一次；没给的参数连冒号去掉；认不出的码原样写码和参数', () => {
  const texts: Readonly<Record<string, string>> = diagnosticMessages.pick('zh-CN');
  expect(
    diagnosticTextOf(texts, {
      code: 'disabled-by-problem',
      params: { name: '演示卡', version: '0.1.0-beta', cause: 'apply-failed' },
    }),
  ).toBe('演示卡 0.1.0-beta 有问题，已停用：启动时出错');
  expect(
    diagnosticTextOf(texts, {
      code: 'fallback-bundled',
      params: { name: '文件服务', bad: '0.2.1-beta', version: '0.2.0-beta', cause: 'apply-failed' },
    }),
  ).toBe('文件服务 0.2.1-beta 起不来，已经换回软件自带的 0.2.0-beta：启动时出错');
  expect(diagnosticTextOf(texts, { code: 'from-the-future', params: { at: 1 } })).toBe(
    'from-the-future（at=1）',
  );
  expect(diagnosticTextOf(texts, { code: 'from-the-future' })).toBe('from-the-future');
});
