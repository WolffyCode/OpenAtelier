import { testLatestPlugin, testMarketPlugin, testPluginList } from '@openatelier/testkit';
import { describe, expect, test } from 'vitest';
import { badgeOf, noticesOf, shouldAutoCheck, toneOfNotice } from './plugin-notices.ts';

const AT = '2026-12-11T08:00:00.000Z';
const NOW = Date.parse(AT);
const MINUTE_MS = 60_000;

function notice(code: string, pluginId?: string) {
  return {
    id: `${code}-1`,
    ...(pluginId === undefined ? {} : { pluginId }),
    problem: { code, at: AT },
  };
}

describe('顶上的提示（需求 0257）', () => {
  test('分红黄蓝：出问题（含插件记录从头重来）红、撤回和没进废纸篓黄、别的蓝；认不出的码当蓝的', () => {
    expect(toneOfNotice('disabled-by-problem')).toBe('bad');
    // 换回了软件自带的、没得换的，跟换回上一个一样是红的（需求 0271）
    expect(toneOfNotice('fallback-bundled')).toBe('bad');
    expect(toneOfNotice('fallback-none')).toBe('bad');
    expect(toneOfNotice('import-rejected')).toBe('bad');
    expect(toneOfNotice('withdrawn')).toBe('warn');
    expect(toneOfNotice('store-reset')).toBe('bad');
    expect(toneOfNotice('removed')).toBe('info');
    expect(toneOfNotice('从没见过的码')).toBe('info');
  });

  test('红的在前；有插件的带出路，起不来停用的带看详情、看日志、重新加载、回到上一个（留着上一个才有）；无关插件的只能关', () => {
    const list = testPluginList({
      notices: [
        notice('removed', 'a.b'),
        notice('disabled-by-problem', 'a.c'),
        notice('app-updating'),
        notice('disabled-by-problem', 'a.d'),
      ],
      plugins: [
        testMarketPlugin({ id: 'a.c', previousVersion: '0.0.1-beta' }),
        testMarketPlugin({ id: 'a.d' }),
      ],
    });
    const notices = noticesOf(list);
    expect(notices.map(({ code }) => code)).toEqual([
      'disabled-by-problem',
      'disabled-by-problem',
      'removed',
      'app-updating',
    ]);
    expect(notices[0]?.actions).toEqual(['details', 'logs', 'reload', 'rollback']);
    expect(notices[1]?.actions).toEqual(['details', 'logs', 'reload']);
    expect(notices[3]?.actions).toEqual([]);
  });

  test('文件被改过（需求 0260）：红的；先给修的出路（重新装一次、从本地导入…，有新版本就更新），再看详情', () => {
    expect(toneOfNotice('damaged')).toBe('bad');
    const damaged = { state: 'damaged' } as const;
    const list = testPluginList({
      notices: [
        notice('damaged', 'a.listed'),
        notice('damaged', 'a.local'),
        notice('damaged', 'a.newer'),
      ],
      plugins: [
        testMarketPlugin({
          ...damaged,
          id: 'a.listed',
          latest: testLatestPlugin({ version: '0.1.0-beta' }),
        }),
        testMarketPlugin({ ...damaged, id: 'a.local', origin: 'local' }),
        testMarketPlugin({
          ...damaged,
          id: 'a.newer',
          latest: testLatestPlugin(),
          hasUpdate: true,
        }),
      ],
    });
    const damagedNotices = noticesOf(list).filter(({ code }) => code === 'damaged');
    expect(damagedNotices.map(({ tone, actions }) => [tone, actions])).toEqual([
      ['bad', ['reinstall', 'details']],
      ['bad', ['import', 'details']],
      ['bad', ['update', 'details']],
    ]);
  });

  test('有新版本：一条蓝的「n 个插件有新版本」带全部更新；拉不到清单：一条黄的带重试、写原因和上次的时间', () => {
    const list = testPluginList({
      index: {
        fetchedAt: AT,
        sequence: 3,
        isChecking: false,
        error: { kind: 'http', status: 503 },
      },
      plugins: [
        testMarketPlugin({ id: 'a.b', hasUpdate: true, latest: testLatestPlugin() }),
        testMarketPlugin({ id: 'a.c', hasUpdate: true, latest: testLatestPlugin() }),
      ],
    });
    const notices = noticesOf(list);
    expect(notices).toEqual([
      expect.objectContaining({
        tone: 'warn',
        code: 'index-http',
        params: { status: 503, fetchedAt: AT },
        actions: ['check'],
      }),
      expect.objectContaining({
        tone: 'info',
        code: 'updates-available',
        params: { count: 2 },
        actions: ['update-all'],
      }),
    ]);
    // 从没拉到过：换一句，不带上次的时间（不留空括号）
    const never = testPluginList({
      index: { fetchedAt: null, sequence: null, isChecking: false, error: { kind: 'network' } },
    });
    expect(noticesOf(never)).toEqual([
      expect.objectContaining({
        key: 'index-network-never',
        code: 'index-network-never',
        params: {},
      }),
    ]);
  });
});

describe('左栏「插件」的角标（需求 0257）', () => {
  test('有新版本写个数；有红色提示或有插件出问题换成红点；都没有不画；还没收到列表不画', () => {
    const updates = testPluginList({ plugins: [testMarketPlugin({ hasUpdate: true })] });
    expect(badgeOf(updates)).toEqual({ kind: 'count', count: 1 });
    expect(badgeOf({ ...updates, notices: [notice('fallback', 'a.b')] })).toEqual({
      kind: 'alert',
    });
    // 插件记录从头重来（需求 0278）：跟哪个插件都无关，也亮红点
    expect(badgeOf(testPluginList({ notices: [notice('store-reset')] }))).toEqual({
      kind: 'alert',
    });
    const damaged = testPluginList({ plugins: [testMarketPlugin({ state: 'damaged' })] });
    expect(badgeOf(damaged)).toEqual({ kind: 'alert' });
    expect(badgeOf(testPluginList())).toBeNull();
    expect(badgeOf(undefined)).toBeNull();
  });
});

describe('打开页签时自己查一次（主人定：离上次超过 10 分钟）', () => {
  test('从没拉到过查；超过 10 分钟查；10 分钟以内不查；正在查不再查', () => {
    const index = { fetchedAt: AT, sequence: 1, isChecking: false };
    expect(shouldAutoCheck({ ...index, fetchedAt: null }, NOW)).toBe(true);
    expect(shouldAutoCheck(index, NOW + 10 * MINUTE_MS + 1)).toBe(true);
    expect(shouldAutoCheck(index, NOW + 10 * MINUTE_MS)).toBe(false);
    expect(shouldAutoCheck({ ...index, fetchedAt: null, isChecking: true }, NOW)).toBe(false);
  });
});
