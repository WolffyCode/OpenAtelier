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
  diagnosticsOf,
  pluginTableOf,
  rollbackVersionOf,
  sectionOf,
  statusOf,
} from './safe-mode-model.ts';

const LATEST = testLatestPlugin();
const CANVAS = testMarketPlugin({
  id: 'openatelier.canvas',
  kind: 'system',
  bundledVersion: '0.1.0-beta',
});
const SERVICE = testMarketPlugin({ id: 'openatelier.demo-service', kind: 'system' });
// 本机 host 版本组里担着角色的
const ROLE_PLUGINS: ReadonlySet<string> = new Set(['openatelier.canvas']);
const CARD = testMarketPlugin({
  id: 'openatelier.demo-card',
  previousVersion: '0.1.0-beta',
  state: 'safe-mode',
});
const GREETER = testMarketPlugin({ id: 'tester.greeter', kind: 'personal', origin: 'local' });
const MISSING = testAvailablePlugin({ id: 'openatelier.sidebar', kind: 'system', latest: LATEST });
const FORMER = testAvailablePlugin({ id: 'tester.old', kind: 'personal', latest: null });

describe('安全模式页的插件表（需求 0267）', () => {
  test('分四段：版本组里担着角色的系统插件、别的系统插件、官方、个人；没装的不进表', () => {
    const list = testPluginList({ plugins: [GREETER, CARD, SERVICE, CANVAS, MISSING, FORMER] });
    const table = pluginTableOf(list, ROLE_PLUGINS);
    expect(
      [...table.entries()].map(([section, plugins]) => [section, plugins.map(({ id }) => id)]),
    ).toEqual([
      ['ui-system', ['openatelier.canvas']],
      ['core-system', ['openatelier.demo-service']],
      ['official', ['openatelier.demo-card']],
      ['personal', ['tester.greeter']],
    ]);
    expect(sectionOf(MISSING, ROLE_PLUGINS)).toBeUndefined();
    expect(sectionOf(CANVAS, new Set())).toBe('core-system');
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

  test('诊断信息：为什么在这、软件版本、接口级别、每个装着的插件的版本和状态；没连上也拷得出', () => {
    const list = testPluginList({
      plugins: [CARD, MISSING, { ...GREETER, problem: { code: 'files-tampered', at: 'x' } }],
    });
    const text = diagnosticsOf({ reason: 'safe-start', list });
    expect(text).toContain('safe-mode: safe-start');
    expect(text).toContain(`app: ${list.app.version}`);
    expect(text).toContain('plugin-api: host');
    expect(text).toContain(`openatelier.demo-card ${CARD.version ?? ''} official safe-mode`);
    expect(text).toContain('(files-tampered)');
    expect(text).not.toContain('openatelier.sidebar');
    expect(diagnosticsOf({ reason: 'requested', list: undefined })).toBe(
      'safe-mode: requested\nhost: not connected',
    );
  });
});
