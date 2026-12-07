import { describe, expect, test } from 'vitest';
import {
  installedPluginOfHost,
  isStoppedByHost,
  mergedDiagnostics,
  mergedStateOf,
} from './plugin-merge.ts';
import { testHostReport } from './testing.ts';

describe('页面和 host 合出一个状态（需求 0111）', () => {
  test('host 没报这个插件：就是页面的状态', () => {
    expect(mergedStateOf('waiting', null)).toBe('waiting');
  });

  test('host 报停用、安全模式：以 host 为准，压过页面的任何状态', () => {
    expect(mergedStateOf('running', 'disabled')).toBe('disabled');
    expect(mergedStateOf('failed', 'disabled')).toBe('disabled');
    expect(mergedStateOf('failed', 'safe-mode')).toBe('safe-mode');
    expect(isStoppedByHost('disabled')).toBe(true);
    expect(isStoppedByHost('safe-mode')).toBe(true);
    expect(isStoppedByHost('failed')).toBe(false);
  });

  test.each([
    ['running', 'waiting', 'waiting'],
    ['waiting', 'incompatible', 'incompatible'],
    ['incompatible', 'failed', 'failed'],
    ['failed', 'running', 'failed'],
    ['incompatible', 'waiting', 'incompatible'],
    ['running', 'running', 'running'],
  ])('页面 %s、host %s：取更差的 %s', (clientState, hostState, expected) => {
    expect(mergedStateOf(clientState, hostState)).toBe(expected);
  });

  test('disabled 是页面自己停着的：host 报运行时合起来是运行（host 说了算）', () => {
    expect(mergedStateOf('disabled', 'running')).toBe('running');
  });

  test('host 报了不认识的状态：比运行、等服务醒目，不盖过页面明确的不兼容和失败', () => {
    expect(mergedStateOf('running', 'upgrading')).toBe('upgrading');
    expect(mergedStateOf('waiting', 'upgrading')).toBe('upgrading');
    expect(mergedStateOf('incompatible', 'upgrading')).toBe('incompatible');
    expect(mergedStateOf('failed', 'upgrading')).toBe('failed');
  });
});

describe('两边的诊断合起来', () => {
  test('同一个码加同样的参数只留一条（不分参数的先后），先页面的后 host 的', () => {
    const unknownField = { code: 'unknown-field', params: { field: 'x', note: 'a' } };
    const sameWithOtherOrder = { code: 'unknown-field', params: { note: 'a', field: 'x' } };
    const otherField = { code: 'unknown-field', params: { field: 'y' } };
    const applyFailed = { code: 'apply-failed', params: { message: '后台起不来' } };
    expect(
      mergedDiagnostics([unknownField], [sameWithOtherOrder, otherField, applyFailed]),
    ).toEqual([unknownField, otherField, applyFailed]);
  });

  test('没有参数的诊断按码去重', () => {
    expect(
      mergedDiagnostics([{ code: 'system-cannot-disable' }], [{ code: 'system-cannot-disable' }]),
    ).toEqual([{ code: 'system-cannot-disable' }]);
  });
});

describe('只有 host 报的插件', () => {
  test('界面要的东西取 host 的报告：声明的组件取 components，没有前端半的登记和注入是空的', () => {
    const report = {
      ...testHostReport('openatelier.engine', 'running', 'system'),
      name: { 'zh-CN': '引擎', en: 'Engine' },
      version: '0.0.0-alpha',
      hasClient: false,
      hasHost: true,
      components: [{ type: 'openatelier.engine/panel' }],
      diagnostics: [{ code: 'unknown-field', params: { field: 'x-extra' } }],
    };
    expect(installedPluginOfHost(report)).toEqual({
      id: 'openatelier.engine',
      name: { 'zh-CN': '引擎', en: 'Engine' },
      version: '0.0.0-alpha',
      role: 'system',
      state: 'running',
      clientState: null,
      host: report,
      diagnostics: report.diagnostics,
      declared: { components: [{ type: 'openatelier.engine/panel' }] },
      registered: {},
      inject: [],
    });
  });
});
