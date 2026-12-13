import type { MarketPlugin } from '@openatelier/sdk';
import { testAvailablePlugin, testLatestPlugin, testMarketPlugin } from '@openatelier/testkit';
import { describe, expect, test } from 'vitest';
import {
  hasProblem,
  installedCardOf as installedCardIn,
  marketCardOf as marketCardIn,
  type CardContext,
} from './plugin-cards.ts';

const AT = '2026-12-11T08:00:00.000Z';
const LATEST = testLatestPlugin({ size: 1024 });
const ONLINE: CardContext = { isOffline: false };
const OFFLINE: CardContext = { isOffline: true };

function installedCardOf(plugin: MarketPlugin) {
  return installedCardIn(plugin, ONLINE);
}

function marketCardOf(plugin: MarketPlugin) {
  return marketCardIn(plugin, ONLINE);
}
const PROBLEM = { code: 'apply-failed', at: AT };

describe('卡底右边那一格只放一样，按定稿的顺序取（需求 0257）', () => {
  test('在做的操作排第一：下载中压过有新版本', () => {
    const plugin = testMarketPlugin({
      hasUpdate: true,
      latest: LATEST,
      operation: { id: 'op', kind: 'downloading', progress: 0.5 },
    });
    expect(installedCardOf(plugin).action).toEqual({
      kind: 'progress',
      operation: { id: 'op', kind: 'downloading', progress: 0.5 },
    });
  });

  test('有新版本：能装是「更新」，要先更新软件写明 minApp；卡框淡蓝、版本写「在用 → 新」', () => {
    const card = installedCardOf(testMarketPlugin({ hasUpdate: true, latest: LATEST }));
    expect(card).toMatchObject({
      action: { kind: 'update', version: '0.2.0-beta' },
      tone: 'update',
      version: '0.1.0-beta',
      nextVersion: '0.2.0-beta',
    });
    const blocked = { ...LATEST, isInstallable: false, minApp: '2.0.0-beta' };
    expect(installedCardOf(testMarketPlugin({ hasUpdate: true, latest: blocked })).action).toEqual({
      kind: 'needs-app',
      minApp: '2.0.0-beta',
    });
  });

  test('文件被改过（需求 0260）：总清单里正好是这一版「重新装一次」（蓝的、连不上灰着）；本地来的「从本地导入…」；总清单里有新版本「更新」；都不是进详情', () => {
    const damaged = { state: 'damaged', problem: { code: 'files-tampered', at: AT } } as const;
    const listed = testMarketPlugin({
      ...damaged,
      latest: testLatestPlugin({ version: '0.1.0-beta' }),
    });
    expect(installedCardOf(listed)).toMatchObject({
      action: { kind: 'reinstall' },
      actionMode: 'button',
      isActionPrimary: true,
      isActionEnabled: true,
      status: 'damaged',
      tone: 'problem',
    });
    expect(installedCardIn(listed, OFFLINE).isActionEnabled).toBe(false);
    const local = testMarketPlugin({ ...damaged, origin: 'local' });
    expect(installedCardOf(local).action).toEqual({ kind: 'import' });
    const newer = testMarketPlugin({ ...damaged, latest: LATEST, hasUpdate: true });
    expect(installedCardOf(newer).action).toEqual({ kind: 'update', version: '0.2.0-beta' });
    const notListable = testMarketPlugin({
      ...damaged,
      latest: testLatestPlugin({ version: '0.1.0-beta', isInstallable: false }),
    });
    expect(installedCardOf(notListable).action).toEqual({ kind: 'details' });
  });

  test('起不来停用了「再试一次」；不兼容、等待、文件被改过进详情；撤回了「回到上一个」；兜底的「看日志」', () => {
    const stopped = testMarketPlugin({
      state: 'disabled',
      isEnabled: false,
      disabledReason: 'problem',
      problem: PROBLEM,
    });
    expect(installedCardOf(stopped)).toMatchObject({
      action: { kind: 'retry' },
      status: 'disabled-by-problem',
      tone: 'problem',
    });
    for (const state of ['incompatible', 'waiting', 'damaged']) {
      expect(installedCardOf(testMarketPlugin({ state })).action).toEqual({ kind: 'details' });
    }
    const withdrawn = testMarketPlugin({
      withdrawn: { reason: '坏了', at: AT },
      previousVersion: '0.0.9-beta',
    });
    expect(installedCardOf(withdrawn)).toMatchObject({
      action: { kind: 'rollback', version: '0.0.9-beta' },
      status: 'withdrawn',
    });
    const fallback = testMarketPlugin({
      kind: 'system',
      fallback: { bad: '0.2.0-beta', now: 'previous', problem: PROBLEM },
    });
    expect(installedCardOf(fallback)).toMatchObject({
      action: { kind: 'logs' },
      status: 'fallback',
    });
  });

  test('没事时：自定义插件是开关，系统插件「一直开着」；停用的淡下去', () => {
    expect(installedCardOf(testMarketPlugin()).action).toEqual({ kind: 'toggle', isOn: true });
    expect(installedCardOf(testMarketPlugin({ kind: 'system' })).action).toEqual({
      kind: 'locked',
    });
    const off = testMarketPlugin({ state: 'disabled', isEnabled: false, disabledReason: 'you' });
    expect(installedCardOf(off)).toMatchObject({
      action: { kind: 'toggle', isOn: false },
      status: 'disabled',
      tone: 'dimmed',
    });
  });

  test('正常运行不写状态；已登记还没用到、正在启动、试用中写出来；认不出的状态当正常', () => {
    expect(installedCardOf(testMarketPlugin()).status).toBeNull();
    expect(installedCardOf(testMarketPlugin({ activation: 'registered' })).status).toBe(
      'registered',
    );
    expect(installedCardOf(testMarketPlugin({ activation: 'starting' })).status).toBe('starting');
    expect(installedCardOf(testMarketPlugin({ isTrial: true })).status).toBe('trial');
    expect(installedCardOf(testMarketPlugin({ state: 'constructor' })).status).toBeNull();
  });

  test('没装的系统插件：虚线框、「安装」；市场里没装的「安装」、装了的「✓ 已安装」、以前装过的个人插件「从本地导入…」', () => {
    const missing = testAvailablePlugin({ kind: 'system', latest: LATEST });
    expect(installedCardOf(missing)).toMatchObject({
      action: { kind: 'install', version: '0.2.0-beta' },
      tone: 'placeholder',
      status: 'not-installed',
    });
    expect(marketCardOf(testMarketPlugin({ latest: LATEST })).action).toEqual({
      kind: 'installed',
    });
    const formerly = testAvailablePlugin({
      kind: 'personal',
      latest: null,
      uninstalled: { lastVersion: '0.1.0', at: AT },
    });
    expect(marketCardOf(formerly)).toMatchObject({
      action: { kind: 'import' },
      status: 'formerly-installed',
      version: '0.1.0',
      canDismiss: true,
    });
    // 已安装那一页、没装过的都没有「不再显示」
    expect(installedCardOf(missing).canDismiss).toBe(false);
    expect(marketCardOf(testAvailablePlugin({ latest: LATEST })).canDismiss).toBe(false);
  });

  test('主操作那一格：开关、能点的按钮（安装、更新是蓝的）、只写出来的；连不上时安装、更新灰着，别的照常', () => {
    expect(installedCardOf(testMarketPlugin())).toMatchObject({
      actionMode: 'switch',
      isSwitchOn: true,
    });
    expect(installedCardOf(testMarketPlugin({ kind: 'system' }))).toMatchObject({
      actionMode: 'label',
      hasLockedHint: true,
    });
    const available = testAvailablePlugin({ latest: LATEST });
    expect(marketCardOf(available)).toMatchObject({
      actionMode: 'button',
      isActionPrimary: true,
      isActionEnabled: true,
      version: '0.2.0-beta',
      nextVersion: undefined,
    });
    expect(marketCardIn(available, OFFLINE).isActionEnabled).toBe(false);
    const updatable = testMarketPlugin({ hasUpdate: true, latest: LATEST });
    expect(installedCardIn(updatable, OFFLINE)).toMatchObject({
      action: { kind: 'update' },
      isActionEnabled: false,
    });
    const stopped = testMarketPlugin({
      state: 'disabled',
      isEnabled: false,
      disabledReason: 'problem',
    });
    expect(installedCardIn(stopped, OFFLINE)).toMatchObject({
      action: { kind: 'retry' },
      isActionEnabled: true,
      isStatusBad: true,
    });
  });

  test('来源：系统、官方插件是 OpenAtelier；个人插件写自报的作者，没写就只写个人插件', () => {
    expect(installedCardOf(testMarketPlugin()).source).toEqual({ by: 'openatelier' });
    expect(installedCardOf(testMarketPlugin({ kind: 'personal', author: 'mira' })).source).toEqual({
      by: 'author',
      author: 'mira',
    });
    expect(installedCardOf(testMarketPlugin({ kind: 'personal' })).source).toEqual({
      by: 'unknown-author',
    });
  });

  test('有问题：起不来停用、不兼容、等待、文件被改过、在用兜底；你停的、没装的不算', () => {
    expect(hasProblem(testMarketPlugin({ state: 'damaged' }))).toBe(true);
    expect(
      hasProblem(testMarketPlugin({ state: 'disabled', isEnabled: false, disabledReason: 'you' })),
    ).toBe(false);
    expect(hasProblem(testAvailablePlugin({ state: 'damaged' }))).toBe(false);
  });
});

// 系统插件起不来、换回了 `now` 那一份
const fallenBack = (now: string) =>
  testMarketPlugin({ kind: 'system', fallback: { bad: '0.2.0-beta', now, problem: PROBLEM } });

describe('卡片画廊要的（需求 0271）', () => {
  test('底板：系统插件 system，别的取第一个市场分类，没写、认不出的当工具；层：担角色的界面框架、别的协议和引擎', () => {
    const canvas = testMarketPlugin({ kind: 'system', role: 'canvas', categories: ['cards'] });
    const engine = testMarketPlugin({ kind: 'system', categories: [] });
    expect(installedCardOf(canvas)).toMatchObject({ plate: 'system', layer: 'ui' });
    expect(installedCardOf(engine)).toMatchObject({ plate: 'system', layer: 'core' });
    expect(installedCardOf(testMarketPlugin({ categories: ['chat', 'files'] }))).toMatchObject({
      plate: 'chat',
      layer: undefined,
    });
    expect(installedCardOf(testMarketPlugin({ categories: [] })).plate).toBe('tools');
    expect(installedCardOf(testMarketPlugin({ categories: ['weather'] })).plate).toBe('tools');
  });

  test('「安装 ▾」：没装、要装、软件自带它的才给装回的那一版；装着的、软件没带的不给', () => {
    const former = testAvailablePlugin({ latest: LATEST, bundledVersion: '0.1.0-beta' });
    expect(marketCardOf(former).bundledOffer).toBe('0.1.0-beta');
    expect(marketCardIn(former, OFFLINE)).toMatchObject({
      bundledOffer: '0.1.0-beta',
      isActionEnabled: false,
    });
    expect(marketCardOf(testAvailablePlugin({ latest: LATEST })).bundledOffer).toBeUndefined();
    const installed = testMarketPlugin({ bundledVersion: '0.1.0-beta' });
    expect(marketCardOf(installed).bundledOffer).toBeUndefined();
  });

  test('「安装 ▾」只在要装的那一格给：能装、要先更新软件的给；正在装的不给（0271 一审 S2）', () => {
    const blocked = testLatestPlugin({ isInstallable: false, minApp: '9.0.0' });
    const needsApp = testAvailablePlugin({ latest: blocked, bundledVersion: '0.1.0-beta' });
    expect(marketCardOf(needsApp)).toMatchObject({
      action: { kind: 'needs-app' },
      bundledOffer: '0.1.0-beta',
    });
    const installing = testAvailablePlugin({
      latest: LATEST,
      bundledVersion: '0.1.0-beta',
      operation: { id: 'op', kind: 'downloading', progress: 0.5 },
    });
    expect(marketCardOf(installing)).toMatchObject({
      action: { kind: 'progress' },
      bundledOffer: undefined,
    });
  });

  test('起不来换回了哪一份，状态就写哪一份：上一个、软件自带的、没得换', () => {
    expect(installedCardOf(fallenBack('previous')).status).toBe('fallback');
    expect(installedCardOf(fallenBack('bundled')).status).toBe('fallback-bundled');
    expect(installedCardOf(fallenBack('none')).status).toBe('fallback-none');
    expect(installedCardOf(fallenBack('from-the-future')).status).toBe('fallback');
  });
});
