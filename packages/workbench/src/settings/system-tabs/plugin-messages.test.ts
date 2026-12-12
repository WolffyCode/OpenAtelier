import { PLUGIN_DIAGNOSTIC_CODES } from '@openatelier/sdk';
import { expect, test } from 'vitest';
import { pluginMessages } from './plugin-messages.ts';

test('sdk 诊断码表里的每个码，「插件」页签都有一句话（中英都有）：码表新加的码要跟着加', () => {
  for (const locale of ['zh-CN', 'en'] as const) {
    const texts: Readonly<Record<string, string>> = pluginMessages.pick(locale);
    const missing = PLUGIN_DIAGNOSTIC_CODES.filter((code) => texts[`diag:${code}`] === undefined);
    expect({ locale, missing }).toEqual({ locale, missing: [] });
  }
});
