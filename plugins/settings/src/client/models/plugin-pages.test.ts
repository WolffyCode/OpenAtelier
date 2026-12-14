import type { MarketPlugin } from '@openatelier/sdk';
import {
  testAvailablePlugin,
  testLatestPlugin,
  testMarketPlugin,
  testPluginList,
} from '@openatelier/testkit';
import { describe, expect, test } from 'vitest';
import { updatableIdsOf } from './plugin-cards.ts';
import {
  DEFAULT_INSTALLED_FILTERS,
  DEFAULT_MARKET_FILTERS,
  installedPageOf,
  marketPageOf,
  pluginsListViewOf,
  type DisplayOf,
  type PageOptions,
} from './plugin-pages.ts';

const AT = '2026-12-11T08:00:00.000Z';
const LATEST = testLatestPlugin();

function named(id: string, name: string, overrides: Partial<MarketPlugin> = {}): MarketPlugin {
  return testMarketPlugin({ id, name, description: `${name}的简介`, latest: LATEST, ...overrides });
}

const SERVICE = named('openatelier.test-echo', '回声服务', {
  kind: 'system',
  categories: ['tools'],
});
const MISSING_SYSTEM = testAvailablePlugin({
  id: 'openatelier.terminal',
  name: '终端',
  kind: 'system',
  latest: LATEST,
});
const CARD = named('openatelier.test-echo-card', '回声卡', { hasUpdate: true });
const NOTES = named('openatelier.notes', '便签', {
  isEnabled: false,
  state: 'disabled',
  disabledReason: 'you',
});
const GREETER = named('tester.greeter-new', '新的打招呼', {
  kind: 'personal',
  author: 'mira',
  origin: 'local',
  latest: null,
});
const FORMER = testAvailablePlugin({
  id: 'tester.old',
  name: '旧的',
  kind: 'personal',
  latest: null,
  uninstalled: { lastVersion: '0.1.0', at: AT },
});
const FORMER_OFFICIAL = testAvailablePlugin({
  id: 'openatelier.clock',
  name: '时钟',
  latest: LATEST,
  uninstalled: { lastVersion: '0.1.0-beta', at: AT },
});
const BROKEN = named('openatelier.broken', '坏的', { state: 'damaged' });

const LIST = testPluginList({
  plugins: [SERVICE, MISSING_SYSTEM, CARD, NOTES, GREETER, FORMER, FORMER_OFFICIAL, BROKEN],
});

const displayOf: DisplayOf = (plugin) => ({
  name: typeof plugin.name === 'string' ? plugin.name : plugin.name['zh-CN'],
  description: typeof plugin.description === 'string' ? plugin.description : '',
});

const OPTIONS: PageOptions = { displayOf, disablingId: null };

function idsOf(cards: readonly { readonly id: string }[]): string[] {
  return cards.map(({ id }) => id);
}

describe('已安装（需求 0257，设置定稿第 4.4.3 节）', () => {
  test('分三组；系统插件写「装了 n 个，共 m 个」，没装的也列着；卸载过的不在这里', () => {
    const page = installedPageOf(LIST, DEFAULT_INSTALLED_FILTERS, OPTIONS);
    const [system, official, personal] = page.groups;
    expect(system).toMatchObject({ kind: 'system', installedCount: 1, totalCount: 2 });
    expect(idsOf(system?.cards ?? [])).toEqual([SERVICE.id, MISSING_SYSTEM.id]);
    expect(official?.totalCount).toBeNull();
    expect(idsOf(official?.cards ?? [])).not.toContain(FORMER_OFFICIAL.id);
    expect(idsOf(personal?.cards ?? [])).toEqual([GREETER.id]);
    expect(page.total).toBe(5);
  });

  test('每组有新版本的在前，其余自定义插件按名字；排序换成名字就都按名字', () => {
    const page = installedPageOf(LIST, DEFAULT_INSTALLED_FILTERS, OPTIONS);
    expect(idsOf(page.groups[1]?.cards ?? [])).toEqual([CARD.id, NOTES.id, BROKEN.id]);
    const byName = installedPageOf(LIST, { ...DEFAULT_INSTALLED_FILTERS, sort: 'name' }, OPTIONS);
    expect(idsOf(byName.groups[1]?.cards ?? [])).toEqual([NOTES.id, CARD.id, BROKEN.id]);
  });

  test('「要处理」：有问题的在前、有新版本的在后；搜了、筛了不出', () => {
    const page = installedPageOf(LIST, DEFAULT_INSTALLED_FILTERS, OPTIONS);
    expect(idsOf(page.attention.map(({ card }) => card))).toEqual([BROKEN.id, CARD.id]);
    expect(page.attentionCount).toBe(2);
    const searched = installedPageOf(
      LIST,
      { ...DEFAULT_INSTALLED_FILTERS, query: '回声' },
      OPTIONS,
    );
    expect(searched.attention).toEqual([]);
  });

  test('搜名字、简介、作者、id；分类、种类、状态各筛一次；个数写筛出几个、共几个', () => {
    const cases = [
      [{ query: '便签' }, [NOTES.id]],
      [{ query: 'MIRA' }, [GREETER.id]],
      [{ query: 'test-echo-card' }, [CARD.id]],
      [{ category: 'tools' }, [SERVICE.id]],
      [{ kind: 'personal' }, [GREETER.id]],
      [{ status: 'disabled' }, [NOTES.id]],
      [{ status: 'updates' }, [CARD.id]],
      [{ status: 'problems' }, [BROKEN.id]],
      [{ kind: 'official', status: 'enabled', query: '回声' }, [CARD.id]],
    ] as const;
    for (const [filters, expected] of cases) {
      const page = installedPageOf(LIST, { ...DEFAULT_INSTALLED_FILTERS, ...filters }, OPTIONS);
      const shown = page.groups
        .flatMap((group) => idsOf(group.cards))
        .filter((id) => id !== MISSING_SYSTEM.id);
      expect({ filters, shown }).toEqual({ filters, shown: expected });
      expect({ filters, count: page.shown }).toEqual({ filters, count: expected.length });
    }
  });

  test('「已停用」只筛装着、停了的：没装的系统插件（灰着那张）不算', () => {
    const page = installedPageOf(
      LIST,
      { ...DEFAULT_INSTALLED_FILTERS, status: 'disabled' },
      OPTIONS,
    );
    expect(page.groups.flatMap((group) => idsOf(group.cards))).toEqual([NOTES.id]);
  });

  test('停用前点着的那张卡带上影响（有卡片种类）；别的卡没有', () => {
    const withCards = { ...NOTES, contributes: { ...NOTES.contributes, cardTypes: ['note'] } };
    const list = testPluginList({ plugins: [withCards, CARD] });
    const page = installedPageOf(list, DEFAULT_INSTALLED_FILTERS, {
      displayOf,
      disablingId: NOTES.id,
    });
    const cards = page.groups.flatMap((group) => group.cards);
    expect(cards.find((card) => card.id === NOTES.id)?.disable).toEqual({
      hasCards: true,
      usedBy: [],
    });
    expect(cards.find((card) => card.id === CARD.id)?.disable).toBeNull();
  });

  test('一张卡都没有的组不画（0304）：只装着系统插件时只有系统那一组，照实写装了几个', () => {
    const page = installedPageOf(
      testPluginList({ plugins: [SERVICE] }),
      DEFAULT_INSTALLED_FILTERS,
      OPTIONS,
    );
    expect(page.groups.map((group) => group.kind)).toEqual(['system']);
    expect(page.groups[0]).toMatchObject({ installedCount: 1, totalCount: 1 });
    expect(page.isNoneMatched).toBe(false);
  });

  test('筛完一组都不剩：写「没有符合的插件」；筛掉的组也不画', () => {
    const personal = installedPageOf(
      LIST,
      { ...DEFAULT_INSTALLED_FILTERS, kind: 'personal' },
      OPTIONS,
    );
    expect(personal.groups.map((group) => group.kind)).toEqual(['personal']);
    const none = installedPageOf(
      LIST,
      { ...DEFAULT_INSTALLED_FILTERS, query: '没有这个' },
      OPTIONS,
    );
    expect(none).toMatchObject({ groups: [], isNoneMatched: true });
  });
});

describe('插件市场（需求 0257，设置定稿第 4.4.5 节）', () => {
  test('总清单里的、装着的（0304）、以前装过的个人插件：清单里的在前，装着、清单里没有的接着，以前装过的最后；装过的官方插件看得出以前装过', () => {
    const page = marketPageOf(LIST, DEFAULT_MARKET_FILTERS, OPTIONS);
    expect(idsOf(page.cards)).toEqual([
      SERVICE.id,
      MISSING_SYSTEM.id,
      CARD.id,
      NOTES.id,
      FORMER_OFFICIAL.id,
      BROKEN.id,
      GREETER.id,
      FORMER.id,
    ]);
    expect(page.cards.find((card) => card.id === GREETER.id)).toMatchObject({
      action: { kind: 'installed' },
    });
    const former = page.cards.find((card) => card.id === FORMER_OFFICIAL.id);
    expect(former).toMatchObject({ status: 'formerly-installed', action: { kind: 'install' } });
    expect(page.cards.at(-1)).toMatchObject({ action: { kind: 'import' } });
  });

  test('未安装、已安装、有新版本三种筛选；筛「个人插件」出那一格说明', () => {
    const notInstalled = marketPageOf(
      LIST,
      { ...DEFAULT_MARKET_FILTERS, status: 'not-installed' },
      OPTIONS,
    );
    expect(idsOf(notInstalled.cards)).toEqual([MISSING_SYSTEM.id, FORMER_OFFICIAL.id, FORMER.id]);
    const updates = marketPageOf(LIST, { ...DEFAULT_MARKET_FILTERS, status: 'updates' }, OPTIONS);
    expect(idsOf(updates.cards)).toEqual([CARD.id]);
    expect(updates).toMatchObject({ shown: 1, total: 8 });
    const installed = marketPageOf(
      LIST,
      { ...DEFAULT_MARKET_FILTERS, status: 'installed' },
      OPTIONS,
    );
    expect(idsOf(installed.cards)).toEqual([SERVICE.id, CARD.id, NOTES.id, BROKEN.id, GREETER.id]);
    const personal = marketPageOf(LIST, { ...DEFAULT_MARKET_FILTERS, kind: 'personal' }, OPTIONS);
    expect(personal.isPersonalNote).toBe(true);
    expect(idsOf(personal.cards)).toEqual([GREETER.id, FORMER.id]);
  });

  test('从没拉到过总清单（0304）：写「还没拉到过」，下面照样列着本机装着的；筛完一个都没有就写「没有符合的」，拉没拉到过都一样', () => {
    const never = { fetchedAt: null, sequence: null, isChecking: false };
    const list = testPluginList({ plugins: [SERVICE, GREETER], index: never });
    const page = marketPageOf(list, DEFAULT_MARKET_FILTERS, OPTIONS);
    expect(page).toMatchObject({ isIndexMissing: true, isNoneMatched: false, shown: 2 });
    expect(idsOf(page.cards)).toEqual([SERVICE.id, GREETER.id]);
    const filtered = marketPageOf(list, { ...DEFAULT_MARKET_FILTERS, status: 'updates' }, OPTIONS);
    expect(filtered).toMatchObject({ isIndexMissing: true, isNoneMatched: true });
    const none = marketPageOf(LIST, { ...DEFAULT_MARKET_FILTERS, query: '没有这个' }, OPTIONS);
    expect(none.isNoneMatched).toBe(true);
  });
});

test('「全部更新」只带有新版本又能装的；要先更新软件的不带', () => {
  const blocked = named('openatelier.blocked', '要新软件', {
    hasUpdate: true,
    latest: { ...LATEST, isInstallable: false },
  });
  const list = testPluginList({ plugins: [CARD, blocked, SERVICE] });
  expect(updatableIdsOf(list)).toEqual([CARD.id]);
});

test('列表卡：顶上「全部更新（n）」数能更新的、0 个不出；只算此刻那一页', () => {
  const input = {
    list: LIST,
    page: 'installed' as const,
    installedFilters: DEFAULT_INSTALLED_FILTERS,
    marketFilters: DEFAULT_MARKET_FILTERS,
    disablingId: null,
  };
  const installed = pluginsListViewOf(input, displayOf);
  expect(installed.top).toMatchObject({ page: 'installed', updateAllCount: 1 });
  expect(installed.market).toBeNull();
  expect(installed.installed?.groups).toHaveLength(3);
  const market = pluginsListViewOf({ ...input, page: 'market' }, displayOf);
  expect(market.installed).toBeNull();
  expect(market.market?.cards.length).toBeGreaterThan(0);
  const blocked = named('openatelier.blocked', '要新软件', {
    hasUpdate: true,
    latest: { ...LATEST, isInstallable: false },
  });
  const onlyBlocked = pluginsListViewOf(
    { ...input, list: testPluginList({ plugins: [blocked] }) },
    displayOf,
  );
  expect(onlyBlocked.top.updateAllCount).toBe(0);
  // 连不上：「全部更新」灰着（个数照写），蓝条不带「全部更新」
  const offlineList = testPluginList({
    plugins: LIST.plugins,
    index: { fetchedAt: AT, sequence: 1, isChecking: false, error: { kind: 'network' } },
  });
  const offline = pluginsListViewOf({ ...input, list: offlineList }, displayOf);
  expect(offline.top).toMatchObject({ updateAllCount: 1, isUpdateAllEnabled: false });
  expect(installed.top.isUpdateAllEnabled).toBe(true);
  expect(offline.notices.find((notice) => notice.code === 'updates-available')?.actions).toEqual(
    [],
  );
  // 「n 个插件有新版本」照样写，只是不带「全部更新」
  expect(onlyBlocked.notices).toMatchObject([
    { code: 'updates-available', params: { count: 1 }, actions: [] },
  ]);
});

describe('状态小段的个数、「要处理」那一句（需求 0271）', () => {
  test('已停用、有新版本、有问题按装着的数，不看筛选；「看全部」有有问题的筛有问题', () => {
    const page = installedPageOf(LIST, { ...DEFAULT_INSTALLED_FILTERS, query: '回声' }, OPTIONS);
    expect(page.statusCounts).toEqual({ disabled: 1, updates: 1, problems: 1 });
    const unfiltered = installedPageOf(LIST, DEFAULT_INSTALLED_FILTERS, OPTIONS);
    expect(unfiltered.attentionFilter).toBe('problems');
    const onlyUpdates = installedPageOf(
      testPluginList({ plugins: [SERVICE, CARD] }),
      DEFAULT_INSTALLED_FILTERS,
      OPTIONS,
    );
    expect(onlyUpdates.attentionFilter).toBe('updates');
  });

  test('「要处理」：有问题的写问题，有新版本的写改了什么的第一条', () => {
    const changed = named('openatelier.x', '改过的', {
      hasUpdate: true,
      latest: testLatestPlugin({
        changes: [{ version: '0.2.0-beta', title: 'feat: 多一个徽章', commit: 'aaaaaaaa' }],
      }),
    });
    const problem = { code: 'apply-failed', at: AT };
    const stopped = named('openatelier.y', '停了的', {
      state: 'disabled',
      isEnabled: false,
      disabledReason: 'problem',
      problem,
    });
    const page = installedPageOf(
      testPluginList({ plugins: [changed, stopped] }),
      DEFAULT_INSTALLED_FILTERS,
      OPTIONS,
    );
    expect(page.attention.map(({ line }) => line)).toEqual([
      { kind: 'problem', problem },
      { kind: 'update', change: 'feat: 多一个徽章' },
    ]);
  });

  test('市场「有新版本」的个数；顶上「已安装 n」数装着的', () => {
    expect(marketPageOf(LIST, DEFAULT_MARKET_FILTERS, OPTIONS).updatesCount).toBe(1);
    const view = pluginsListViewOf(
      {
        list: LIST,
        page: 'installed',
        installedFilters: DEFAULT_INSTALLED_FILTERS,
        marketFilters: DEFAULT_MARKET_FILTERS,
        disablingId: null,
      },
      displayOf,
    );
    expect(view.top.installedCount).toBe(5);
  });
});

describe('「要处理」一排最多 3 张（设置稿第 4.4.3 节，0271 一审 S2）', () => {
  test('4 个有新版本：一排只放 3 张，「看全部」写 4 个', () => {
    const updates = ['a', 'b', 'c', 'd'].map((letter) =>
      named(`openatelier.${letter}`, letter, { hasUpdate: true }),
    );
    const page = installedPageOf(
      testPluginList({ plugins: updates }),
      DEFAULT_INSTALLED_FILTERS,
      OPTIONS,
    );
    expect(page.attention).toHaveLength(3);
    expect(page.attentionCount).toBe(4);
  });
});
