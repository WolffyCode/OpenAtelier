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
    host: testHostReport('alice.board', 'running'),
    diagnostics: [],
    declared: { components: [{ type: 'alice.board/board' }] },
    registered: { components: ['alice.board/board'], cardTypes: ['alice.board/board'] },
    inject: ['components', 'cardTypes'],
    ...overrides,
  };
}

// 默认本机 host 在线、配置里没有写停用的
const rowOf = (plugin: InstalledPlugin, isHostOnline = true, disabledIds: readonly string[] = []) =>
  pluginRowOf(plugin, { isHostOnline, isDisabledInConfig: (id) => disabledIds.includes(id) });
const detailOf = (
  plugin: InstalledPlugin,
  isHostOnline = true,
  disabledIds: readonly string[] = [],
) =>
  pluginDetailOf(plugin, {
    app: APP,
    isHostOnline,
    isDisabledInConfig: (id) => disabledIds.includes(id),
  });

describe('列表里的一行（需求 0111）', () => {
  test('没停用的开关是开的，连着本机 host 的第三方插件能点', () => {
    expect(rowOf(pluginOf())).toMatchObject({
      id: 'alice.board',
      isOn: true,
      isLocked: false,
      canToggle: true,
    });
    expect(rowOf(pluginOf({ state: 'disabled' })).isOn).toBe(false);
  });

  test('系统插件没有开关；本机 host 不在线时开关点不了', () => {
    expect(rowOf(pluginOf({ role: 'system' }))).toMatchObject({
      isLocked: true,
      canToggle: false,
    });
    expect(rowOf(pluginOf(), false).canToggle).toBe(false);
  });

  test('安全模式下的第三方插件：开关点得动，显示的是配置里的值，配置里没写就是开着', () => {
    const safe = pluginOf({
      state: 'safe-mode',
      clientState: 'disabled',
      host: testHostReport('alice.board', 'safe-mode'),
    });
    expect(rowOf(safe)).toMatchObject({ state: 'safe-mode', isOn: true, canToggle: true });
    expect(rowOf(safe, true, ['alice.board'])).toMatchObject({ isOn: false, canToggle: true });
    expect(rowOf(safe, true, ['bob.other']).isOn).toBe(true);
  });

  test('安全模式下 host 不在线：开关灰着，显示的还是配置里的值', () => {
    const safe = pluginOf({ state: 'safe-mode', host: testHostReport('alice.board', 'safe-mode') });
    expect(rowOf(safe, false, ['alice.board'])).toMatchObject({ isOn: false, canToggle: false });
  });

  test('只看合并状态是不是安全模式：照常运行的（自带、系统）不读配置，看自己的状态', () => {
    const running = pluginOf({ role: 'builtin', state: 'running' });
    expect(rowOf(running, true, ['alice.board']).isOn).toBe(true);
    expect(rowOf(pluginOf({ state: 'disabled' }), true, []).isOn).toBe(false);
  });

  test('不认识的状态、角色原样带着，不当成系统插件', () => {
    expect(rowOf(pluginOf({ state: 'upgrading', role: 'partner' }))).toMatchObject({
      state: 'upgrading',
      role: 'partner',
      isLocked: false,
    });
  });
});

describe('host 不管的插件（需求 0111 审核）', () => {
  // 页面独有的插件（比如示例插件，开发 host 只按出厂清单装）：host 的表里没有它，host 对它的启用、停用回 NOT_FOUND
  test('开关点不了：不经 host 的插件，host 在线也没处写配置', () => {
    const pageOnly = pluginOf({ host: null });
    expect(rowOf(pageOnly).canToggle).toBe(false);
    expect(detailOf(pageOnly).canToggle).toBe(false);
  });

  test('重新加载：页面独有的插件不要 host 在线（只重起前端半）；host 报了的要在线', () => {
    const pageOnly = pluginOf({ host: null });
    expect(detailOf(pageOnly, false).canReload).toBe(true);
    const reported = pluginOf({ host: testHostReport('alice.board', 'running') });
    expect(detailOf(reported).canReload).toBe(true);
    expect(detailOf(reported, false).canReload).toBe(false);
  });

  test('只有后台半的插件重新加载要 host 在线', () => {
    const hostOnly = pluginOf({
      clientState: null,
      host: testHostReport('alice.board', 'running'),
    });
    expect(detailOf(hostOnly).canReload).toBe(true);
    expect(detailOf(hostOnly, false).canReload).toBe(false);
  });
});

describe('host 报来的任意字符串不当成表里的名字（需求 0111 审核）', () => {
  test.each(['constructor', 'toString', '__proto__', 'hasOwnProperty'])(
    '角色叫 %s：来源不画，不当成出厂的',
    (role) => {
      expect(detailOf(pluginOf({ role })).source).toBeNull();
    },
  );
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

const sourceOf = (role: string) => detailOf(pluginOf({ role })).source;

describe('详情卡要画的（需求 0111）', () => {
  test('版本的通道比软件的更前才标；接口级别取页面清单的要求和软件的级别', () => {
    const detail = detailOf(pluginOf({ version: '0.5.0-alpha.3', requiredApi: 2 }));
    expect(detail).toMatchObject({
      isAheadOfApp: true,
      requiredApi: 2,
      appApi: 3,
      appChannel: 'beta',
    });
    expect(detailOf(pluginOf({ version: '0.4.0-release' })).isAheadOfApp).toBe(false);
    expect(detailOf(pluginOf({ version: '' })).isAheadOfApp).toBe(false);
  });

  test('没有页面清单的（只有后台半的）没有接口级别', () => {
    expect(detailOf(pluginOf()).requiredApi).toBeUndefined();
  });

  test('来源：系统、自带写出厂，第三方写本地，不认识的角色不写', () => {
    expect(sourceOf('system')).toBe('bundled');
    expect(sourceOf('builtin')).toBe('bundled');
    expect(sourceOf('third-party')).toBe('local');
    expect(sourceOf('partner')).toBeNull();
  });

  test('host 让前端停着的（停用、安全模式）不算两边不一致，不分开写', () => {
    const disabled = pluginOf({ state: 'disabled', clientState: 'disabled' });
    const byHost = (state: string) => ({ ...disabled, host: testHostReport('alice.board', state) });
    expect(detailOf(byHost('disabled')).halves).toBeNull();
    expect(detailOf(byHost('safe-mode')).halves).toBeNull();
  });

  test('两边的状态不一样才分开写', () => {
    const host = testHostReport('alice.board', 'failed');
    expect(detailOf(pluginOf({ state: 'failed', host })).halves).toEqual({
      client: 'running',
      host: 'failed',
    });
    expect(
      detailOf(pluginOf({ host: testHostReport('alice.board', 'running') })).halves,
    ).toBeNull();
    expect(detailOf(pluginOf({ clientState: null, host })).halves).toBeNull();
  });

  test('重新加载：停用着、安全模式下、没连上 host 时点不了；安全模式下说明是安全模式', () => {
    expect(detailOf(pluginOf()).canReload).toBe(true);
    expect(detailOf(pluginOf({ state: 'disabled' })).canReload).toBe(false);
    const safe = detailOf(pluginOf({ state: 'safe-mode' }));
    expect(safe).toMatchObject({ canReload: false, isInSafeMode: true });
    expect(detailOf(pluginOf()).isInSafeMode).toBe(false);
    expect(detailOf(pluginOf(), false).canReload).toBe(false);
  });
});
