import { describe, expect, test } from 'vitest';
import {
  isPluginDiagnosticCode,
  PLUGIN_DIAGNOSTIC_CODES,
  PLUGIN_MAX_FAILURES,
} from './plugin-api.ts';

describe('认不认识 host 报来的值（需求 0111）', () => {
  test('本机认得的诊断码都认；更新的 host 报的新值不认', () => {
    expect(PLUGIN_DIAGNOSTIC_CODES.every((code) => isPluginDiagnosticCode(code))).toBe(true);
    expect(isPluginDiagnosticCode('quota-exceeded')).toBe(false);
  });

  test('后台半连着失败的上限是 3 次：host 和「已安装」用同一个数', () => {
    expect(PLUGIN_MAX_FAILURES).toBe(3);
  });
});
