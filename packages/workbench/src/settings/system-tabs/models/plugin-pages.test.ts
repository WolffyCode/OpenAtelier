import type { LatestPlugin, MarketPlugin } from '@openatelier/protocol';
import {
  testAvailablePlugin,
  testMarketPlugin,
  testPluginList,
} from '@openatelier/protocol/testing';
import { describe, expect, test } from 'vitest';
import {
  DEFAULT_INSTALLED_FILTERS,
  DEFAULT_MARKET_FILTERS,
  installedPageOf,
  marketPageOf,
  updatableIdsOf,
  type DisplayOf,
} from './plugin-pages.ts';

const AT = '2026-12-11T08:00:00.000Z';
const LATEST: LatestPlugin = {
  version: '0.2.0-beta',
  publishedAt: AT,
  size: 1,
  minApp: '1.0.0-beta',
  changes: [],
  capabilities: [],
  isInstallable: true,
};

function named(id: string, name: string, overrides: Partial<MarketPlugin> = {}): MarketPlugin {
  return testMarketPlugin({ id, name, description: `${name}的简介`, latest: LATEST, ...overrides });
}

const SERVICE = named('openatelier.demo-service', '演示服务', {
  kind: 'system',
  categories: ['tools'],
});
const MISSING_SYSTEM = testAvailablePlugin({
  id: 'openatelier.terminal',
  name: '终端',
  kind: 'system',
  latest: LATEST,
});
const CARD = named('openatelier.demo-card', '演示卡', { hasUpdate: true });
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

function idsOf(cards: readonly { readonly id: string }[]): string[] {
  return cards.map(({ id }) => id);
}

describe('已安装（需求 0257，设置定稿第 4.4.3 节）', () => {
  test('分三组；系统插件写「装了 n 个，共 m 个」，没装的也列着；卸载过的不在这里', () => {
    const page = installedPageOf(LIST, DEFAULT_INSTALLED_FILTERS, displayOf);
    const [system, official, personal] = page.groups;
    expect(system).toMatchObject({ kind: 'system', installedCount: 1, totalCount: 2 });
    expect(idsOf(system?.cards ?? [])).toEqual([SERVICE.id, MISSING_SYSTEM.id]);
    expect(official?.totalCount).toBeNull();
    expect(idsOf(official?.cards ?? [])).not.toContain(FORMER_OFFICIAL.id);
    expect(idsOf(personal?.cards ?? [])).toEqual([GREETER.id]);
    expect(page.total).toBe(5);
  });

  test('每组有新版本的在前，其余自定义插件按名字；排序换成名字就都按名字', () => {
    const page = installedPageOf(LIST, DEFAULT_INSTALLED_FILTERS, displayOf);
    expect(idsOf(page.groups[1]?.cards ?? [])).toEqual([CARD.id, NOTES.id, BROKEN.id]);
    const byName = installedPageOf(LIST, { ...DEFAULT_INSTALLED_FILTERS, sort: 'name' }, displayOf);
    expect(idsOf(byName.groups[1]?.cards ?? [])).toEqual([NOTES.id, BROKEN.id, CARD.id]);
  });

  test('「要处理」：有问题的在前、有新版本的在后；搜了、筛了不出', () => {
    const page = installedPageOf(LIST, DEFAULT_INSTALLED_FILTERS, displayOf);
    expect(idsOf(page.attention)).toEqual([BROKEN.id, CARD.id]);
    expect(page.attentionCount).toBe(2);
    const searched = installedPageOf(
      LIST,
      { ...DEFAULT_INSTALLED_FILTERS, query: '演示' },
      displayOf,
    );
    expect(searched.attention).toEqual([]);
  });

  test('搜名字、简介、作者、id；分类、种类、状态各筛一次；个数写筛出几个、共几个', () => {
    const cases = [
      [{ query: '便签' }, [NOTES.id]],
      [{ query: 'MIRA' }, [GREETER.id]],
      [{ query: 'demo-card' }, [CARD.id]],
      [{ category: 'tools' }, [SERVICE.id]],
      [{ kind: 'personal' }, [GREETER.id]],
      [{ status: 'disabled' }, [NOTES.id]],
      [{ status: 'updates' }, [CARD.id]],
      [{ status: 'problems' }, [BROKEN.id]],
      [{ kind: 'official', status: 'enabled', query: '演示' }, [CARD.id]],
    ] as const;
    for (const [filters, expected] of cases) {
      const page = installedPageOf(LIST, { ...DEFAULT_INSTALLED_FILTERS, ...filters }, displayOf);
      const shown = page.groups
        .flatMap((group) => idsOf(group.cards))
        .filter((id) => id !== MISSING_SYSTEM.id);
      expect({ filters, shown }).toEqual({ filters, shown: expected });
      expect({ filters, count: page.shown }).toEqual({ filters, count: expected.length });
    }
  });

  test('一个插件都没有：三组都空，共 0 个', () => {
    const page = installedPageOf(testPluginList(), DEFAULT_INSTALLED_FILTERS, displayOf);
    expect(page.total).toBe(0);
    expect(page.groups.every((group) => group.cards.length === 0)).toBe(true);
  });
});

describe('插件市场（需求 0257，设置定稿第 4.4.5 节）', () => {
  test('总清单里的加上以前装过的个人插件，个人插件排在后面；装过的官方插件看得出以前装过', () => {
    const page = marketPageOf(LIST, DEFAULT_MARKET_FILTERS, displayOf);
    expect(idsOf(page.cards)).toEqual([
      SERVICE.id,
      MISSING_SYSTEM.id,
      CARD.id,
      NOTES.id,
      FORMER_OFFICIAL.id,
      BROKEN.id,
      FORMER.id,
    ]);
    const former = page.cards.find((card) => card.id === FORMER_OFFICIAL.id);
    expect(former).toMatchObject({ status: 'formerly-installed', action: { kind: 'install' } });
    expect(page.cards.at(-1)).toMatchObject({ action: { kind: 'import' } });
  });

  test('未安装、已安装、有新版本三种筛选；筛「个人插件」出那一格说明', () => {
    const notInstalled = marketPageOf(
      LIST,
      { ...DEFAULT_MARKET_FILTERS, status: 'not-installed' },
      displayOf,
    );
    expect(idsOf(notInstalled.cards)).toEqual([MISSING_SYSTEM.id, FORMER_OFFICIAL.id, FORMER.id]);
    const updates = marketPageOf(LIST, { ...DEFAULT_MARKET_FILTERS, status: 'updates' }, displayOf);
    expect(idsOf(updates.cards)).toEqual([CARD.id]);
    expect(updates).toMatchObject({ shown: 1, total: 7 });
    const personal = marketPageOf(LIST, { ...DEFAULT_MARKET_FILTERS, kind: 'personal' }, displayOf);
    expect(personal.isPersonalNote).toBe(true);
    expect(idsOf(personal.cards)).toEqual([FORMER.id]);
  });

  test('从没拉到过总清单：写「还没拉到过」', () => {
    const list = testPluginList({ index: { fetchedAt: null, sequence: null, isChecking: false } });
    expect(marketPageOf(list, DEFAULT_MARKET_FILTERS, displayOf).isIndexMissing).toBe(true);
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
