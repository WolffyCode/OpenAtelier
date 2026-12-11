import type { LatestPlugin } from '@openatelier/protocol';
import { testAvailablePlugin, testMarketPlugin } from '@openatelier/protocol/testing';
import { describe, expect, test } from 'vitest';
import { hasProblem, installedCardOf, marketCardOf } from './plugin-cards.ts';

const AT = '2026-12-11T08:00:00.000Z';
const LATEST: LatestPlugin = {
  version: '0.2.0-beta',
  publishedAt: AT,
  size: 1024,
  minApp: '1.0.0-beta',
  changes: [],
  capabilities: [],
  isInstallable: true,
};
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
