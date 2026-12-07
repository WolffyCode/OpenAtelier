import { describe, expect, test } from 'vitest';
import {
  isPluginDiagnosticCode,
  isPluginRole,
  isPluginState,
  isStoppedByHost,
  PLUGIN_DIAGNOSTIC_CODES,
  PLUGIN_MAX_FAILURES,
  PLUGIN_ROLES,
  PLUGIN_STATES,
} from './plugin-api.ts';

describe('认不认识 host 报来的值（需求 0111）', () => {
  test('本机认得的状态、角色、诊断码都认；更新的 host 报的新值不认', () => {
    expect(PLUGIN_STATES.every((state) => isPluginState(state))).toBe(true);
    expect(PLUGIN_ROLES.every((role) => isPluginRole(role))).toBe(true);
    expect(PLUGIN_DIAGNOSTIC_CODES.every((code) => isPluginDiagnosticCode(code))).toBe(true);
    expect(isPluginState('upgrading')).toBe(false);
    expect(isPluginRole('partner')).toBe(false);
    expect(isPluginDiagnosticCode('quota-exceeded')).toBe(false);
    expect(isPluginState('')).toBe(false);
  });

  test('host 让插件停着的只有停用和安全模式，别的状态（含不认识的）不算', () => {
    expect(isStoppedByHost('disabled')).toBe(true);
    expect(isStoppedByHost('safe-mode')).toBe(true);
    for (const state of ['running', 'failed', 'waiting', 'incompatible', 'upgrading', 'toString']) {
      expect(isStoppedByHost(state)).toBe(false);
    }
  });

  test('原型上的名字不当成认得的值', () => {
    expect(isPluginState('toString')).toBe(false);
    expect(isPluginRole('constructor')).toBe(false);
  });

  test('后台半连着失败的上限是 3 次：host 和「已安装」用同一个数', () => {
    expect(PLUGIN_MAX_FAILURES).toBe(3);
  });
});
