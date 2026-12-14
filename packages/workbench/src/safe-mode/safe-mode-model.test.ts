import {
  testAvailablePlugin,
  testLatestPlugin,
  testMarketPlugin,
  testPluginList,
} from '@openatelier/protocol/testing';
import { describe, expect, test } from 'vitest';
import {
  bundledVersionOf,
  canToggle,
  missingPlanOf,
  pluginTableOf,
  rollbackVersionOf,
  sectionOf,
  statusOf,
} from './safe-mode-model.ts';

const LATEST = testLatestPlugin();
const CANVAS = testMarketPlugin({
  id: 'openatelier.canvas',
  kind: 'system',
  role: 'canvas',
  bundledVersion: '0.1.0-beta',
});
const SERVICE = testMarketPlugin({ id: 'openatelier.test-echo', kind: 'system' });
const CARD = testMarketPlugin({
  id: 'openatelier.test-echo-card',
  previousVersion: '0.1.0-beta',
  state: 'safe-mode',
});
const GREETER = testMarketPlugin({ id: 'tester.greeter', kind: 'personal', origin: 'local' });
const MISSING = testAvailablePlugin({ id: 'openatelier.sidebar', kind: 'system', latest: LATEST });
const FORMER = testAvailablePlugin({ id: 'tester.old', kind: 'personal', latest: null });

describe('安全模式页的插件表（需求 0267）', () => {
  test('分四段：担着角色的系统插件、别的系统插件、官方、个人；没装的不进表', () => {
    const list = testPluginList({ plugins: [GREETER, CARD, SERVICE, CANVAS, MISSING, FORMER] });
    const table = pluginTableOf(list);
    expect(
      [...table.entries()].map(([section, plugins]) => [section, plugins.map(({ id }) => id)]),
    ).toEqual([
      ['ui-system', ['openatelier.canvas']],
      ['core-system', ['openatelier.test-echo']],
      ['official', ['openatelier.test-echo-card']],
      ['personal', ['tester.greeter']],
    ]);
    expect(sectionOf(MISSING)).toBeUndefined();
  });

  test('刚装上、还没重新载入进版本组的界面系统插件按 role 归界面框架那段（0289 发现）', () => {
    const fresh = testMarketPlugin({ id: 'openatelier.sidebar', kind: 'system', role: 'sidebar' });
    expect(sectionOf(fresh)).toBe('ui-system');
  });

  test('状态：安全模式下没启动、你停的、起不来停的、对不上的、别的都是运行中', () => {
    expect(statusOf(CARD)).toBe('safe-mode');
    expect(statusOf(testMarketPlugin({ state: 'disabled', disabledReason: 'you' }))).toBe(
      'disabled',
    );
    expect(statusOf(testMarketPlugin({ state: 'disabled', disabledReason: 'problem' }))).toBe(
      'failed',
    );
    for (const state of ['incompatible', 'waiting', 'damaged']) {
      expect(statusOf(testMarketPlugin({ state }))).toBe('failed');
    }
    expect(statusOf(testMarketPlugin({ state: 'shadowed' }))).toBe('running');
  });

  test('停用、启用只给官方、个人插件；回到上一个版本有上一个才有，系统插件也能点', () => {
    expect([CANVAS, SERVICE, CARD, GREETER, MISSING].map((plugin) => canToggle(plugin))).toEqual([
      false,
      false,
      true,
      true,
      false,
    ]);
    expect(rollbackVersionOf(CARD)).toBe('0.1.0-beta');
    expect(rollbackVersionOf({ ...CANVAS, previousVersion: '0.2.0-beta' })).toBe('0.2.0-beta');
    expect(rollbackVersionOf(GREETER)).toBeUndefined();
    expect(bundledVersionOf(CANVAS)).toBe('0.1.0-beta');
    expect(bundledVersionOf(GREETER)).toBeUndefined();
    expect(bundledVersionOf({ ...MISSING, bundledVersion: '0.1.0-beta' })).toBeUndefined();
  });
});

describe('缺的系统插件该装哪个（需求 0279）', () => {
  const SIDEBAR_LISTED = testAvailablePlugin({
    id: 'openatelier.sidebar',
    kind: 'system',
    role: 'sidebar',
    latest: LATEST,
  });
  const SETTINGS_INSTALLED = testMarketPlugin({
    id: 'openatelier.settings',
    kind: 'system',
    role: 'settings',
    state: 'damaged',
  });
  // 角色对、却不是系统插件：总清单不会这样写，这里也不认（一审 S1）
  const FAKE_CANVAS = testAvailablePlugin({
    id: 'tester.canvas',
    kind: 'official',
    role: 'canvas',
    latest: LATEST,
  });
  const NOTHING_ELSE = { installedButDown: [], unavailable: [], unlisted: [] };

  test('总清单里有、没装、担这个角色的系统插件就装它；装着却没起来的指到插件表；只认系统插件，别的算总清单里没有', () => {
    const list = testPluginList({ plugins: [SIDEBAR_LISTED, SETTINGS_INSTALLED, FAKE_CANVAS] });
    const plan = missingPlanOf(list, ['canvas', 'sidebar', 'settings']);
    expect(plan.installable.map(({ id }) => id)).toEqual(['openatelier.sidebar']);
    expect(plan).toMatchObject({
      installedButDown: ['settings'],
      unavailable: [],
      unlisted: ['canvas'],
      isIndexMissing: false,
    });
  });

  test('总清单里有、却没有这个软件能装的版本（不兼容、都撤回了，latest 是 null）：跟清单里没有分开写（审核后半第 3 条）', () => {
    const withdrawn = { ...SIDEBAR_LISTED, latest: null };
    const plan = missingPlanOf(testPluginList({ plugins: [withdrawn] }), ['sidebar']);
    expect(plan).toEqual({
      installable: [],
      ...NOTHING_ELSE,
      unavailable: ['sidebar'],
      isIndexMissing: false,
    });
  });

  test('还没拿到过总清单：没装的不知道该装哪个，写「连上网才能装」；装着没起来的照样指到插件表', () => {
    const list = testPluginList({
      index: { fetchedAt: null, sequence: null, isChecking: false },
      plugins: [SIDEBAR_LISTED, SETTINGS_INSTALLED],
    });
    expect(missingPlanOf(list, ['sidebar', 'settings'])).toEqual({
      installable: [],
      ...NOTHING_ELSE,
      installedButDown: ['settings'],
      isIndexMissing: true,
    });
  });
});
