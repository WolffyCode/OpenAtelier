import type { InstalledPlugin } from '@openatelier/sdk';
import { testHostReport } from '@openatelier/testkit';
import { describe, expect, test } from 'vitest';
import {
  addedKindsOf,
  alertsOf,
  isRetryExhausted,
  pluginDetailOf,
  pluginRowOf,
  servicesOf,
} from './plugin-data.ts';

const APP = { channel: 'beta', api: 3 } as const;

function pluginOf(overrides: Partial<InstalledPlugin> = {}): InstalledPlugin {
  return {
    id: 'alice.board',
    name: '看板',
    version: '0.4.1-beta',
    role: 'third-party',
    state: 'running',
    clientState: 'running',
    host: null,
    diagnostics: [],
    declared: { components: [{ type: 'alice.board/board' }] },
    registered: { components: ['alice.board/board'], cardTypes: ['alice.board/board'] },
    inject: ['components', 'cardTypes'],
    ...overrides,
  };
}

describe('列表里的一行（需求 0111）', () => {
  test('没停用的开关是开的，连着本机 host 的第三方插件能点', () => {
    expect(pluginRowOf(pluginOf(), true)).toMatchObject({
      id: 'alice.board',
      isOn: true,
      isLocked: false,
      canToggle: true,
    });
    expect(pluginRowOf(pluginOf({ state: 'disabled' }), true).isOn).toBe(false);
  });

  test('系统插件没有开关；本机 host 不在线、安全模式下开关点不了', () => {
    expect(pluginRowOf(pluginOf({ role: 'system' }), true)).toMatchObject({
      isLocked: true,
      canToggle: false,
    });
    expect(pluginRowOf(pluginOf(), false).canToggle).toBe(false);
    const inSafeMode = pluginRowOf(pluginOf({ state: 'safe-mode' }), true);
    expect(inSafeMode).toMatchObject({ isOn: true, canToggle: false });
  });

  test('不认识的状态、角色原样带着，不当成系统插件', () => {
    expect(pluginRowOf(pluginOf({ state: 'upgrading', role: 'partner' }), true)).toMatchObject({
      state: 'upgrading',
      role: 'partner',
      isLocked: false,
    });
  });
});

describe('详情顶上的提示（需求 0111）', () => {
  test('运行中没有提示', () => {
    expect(alertsOf(pluginOf())).toEqual([]);
  });

  test('失败：列出失败的原因，带上 host 报的连续失败次数；不认识的码也列', () => {
    const apply = { code: 'apply-failed', params: { message: '后台起不来' } };
    const unknownField = { code: 'unknown-field', params: { field: 'x' } };
    const future = { code: 'quota-exceeded' };
    const host = { ...testHostReport('alice.board', 'failed'), failures: 2 };
    const alerts = alertsOf(
      pluginOf({ state: 'failed', diagnostics: [unknownField, apply, future], host }),
    );
    expect(alerts).toEqual([{ kind: 'failed', reasons: [apply, future], failures: 2 }]);
  });

  test('不兼容：列出要第几级、本机第几级这类诊断', () => {
    const tooNew = { code: 'api-too-new', params: { required: 4, available: 3 } };
    expect(alertsOf(pluginOf({ state: 'incompatible', diagnostics: [tooNew] }))).toEqual([
      { kind: 'incompatible', reasons: [tooNew] },
    ]);
  });

  test('等服务、停用、安全模式、不认识的状态各有各的提示', () => {
    const waiting = { code: 'waiting-for-service', params: { services: 'agents' } };
    expect(alertsOf(pluginOf({ state: 'waiting', diagnostics: [waiting] }))).toEqual([
      { kind: 'waiting', reasons: [waiting] },
    ]);
    expect(alertsOf(pluginOf({ state: 'disabled' }))).toEqual([{ kind: 'disabled' }]);
    expect(alertsOf(pluginOf({ state: 'safe-mode' }))).toEqual([{ kind: 'safe-mode' }]);
    expect(alertsOf(pluginOf({ state: 'upgrading' }))).toEqual([
      { kind: 'unknown', state: 'upgrading' },
    ]);
  });

  test('连着失败到了上限才算不再自动重试', () => {
    expect(isRetryExhausted(2)).toBe(false);
    expect(isRetryExhausted(3)).toBe(true);
  });
});

describe('会加的东西、用到的服务（需求 0111）', () => {
  test('每种取实际登记的和清单声明的里多的那个数，没有的种类不列', () => {
    expect(addedKindsOf(pluginOf())).toEqual([
      { kind: 'components', count: 1 },
      { kind: 'cardTypes', count: 1 },
    ]);
  });

  test('停着的插件什么都没登记，也看得到清单声明的组件', () => {
    expect(addedKindsOf(pluginOf({ registered: {} }))).toEqual([{ kind: 'components', count: 1 }]);
  });

  test('用到的服务是它 inject 的，有后台半的再加在 host 上跑代码，不重复', () => {
    const host = { ...testHostReport('alice.board', 'running'), hasHost: true };
    expect(servicesOf(pluginOf({ host }))).toEqual(['components', 'cardTypes', 'remote']);
    expect(servicesOf(pluginOf({ inject: ['remote'], host }))).toEqual(['remote']);
    expect(servicesOf(pluginOf())).toEqual(['components', 'cardTypes']);
  });
});

const sourceOf = (role: string) => pluginDetailOf(pluginOf({ role }), APP, true).source;

describe('详情卡要画的（需求 0111）', () => {
  test('版本的通道比软件的更前才标；接口级别取页面清单的要求和软件的级别', () => {
    const detail = pluginDetailOf(
      pluginOf({ version: '0.5.0-alpha.3', requiredApi: 2 }),
      APP,
      true,
    );
    expect(detail).toMatchObject({
      isAheadOfApp: true,
      requiredApi: 2,
      appApi: 3,
      appChannel: 'beta',
    });
    expect(pluginDetailOf(pluginOf({ version: '0.4.0-release' }), APP, true).isAheadOfApp).toBe(
      false,
    );
    expect(pluginDetailOf(pluginOf({ version: '' }), APP, true).isAheadOfApp).toBe(false);
  });

  test('没有页面清单的（只有后台半的）没有接口级别', () => {
    expect(pluginDetailOf(pluginOf(), APP, true).requiredApi).toBeUndefined();
  });

  test('来源：系统、自带写出厂，第三方写本地，不认识的角色不写', () => {
    expect(sourceOf('system')).toBe('bundled');
    expect(sourceOf('builtin')).toBe('bundled');
    expect(sourceOf('third-party')).toBe('local');
    expect(sourceOf('partner')).toBeNull();
  });

  test('两边的状态不一样才分开写', () => {
    const host = testHostReport('alice.board', 'failed');
    expect(pluginDetailOf(pluginOf({ state: 'failed', host }), APP, true).halves).toEqual({
      client: 'running',
      host: 'failed',
    });
    expect(
      pluginDetailOf(pluginOf({ host: testHostReport('alice.board', 'running') }), APP, true)
        .halves,
    ).toBeNull();
    expect(pluginDetailOf(pluginOf({ clientState: null, host }), APP, true).halves).toBeNull();
  });

  test('重新加载：停用着、安全模式下、没连上 host 时点不了', () => {
    expect(pluginDetailOf(pluginOf(), APP, true).canReload).toBe(true);
    expect(pluginDetailOf(pluginOf({ state: 'disabled' }), APP, true).canReload).toBe(false);
    expect(pluginDetailOf(pluginOf({ state: 'safe-mode' }), APP, true).canReload).toBe(false);
    expect(pluginDetailOf(pluginOf(), APP, false).canReload).toBe(false);
  });
});
