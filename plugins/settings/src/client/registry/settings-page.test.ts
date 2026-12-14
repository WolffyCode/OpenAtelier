import { hostIdSchema, type PluginSettingsTabs, type SettingsContribution } from '@openatelier/sdk';
import { describe, expect, test, vi } from 'vitest';
import {
  LEVEL,
  NOWHERE,
  ON_CANVAS,
  openFromLayer,
  ownPage,
  PLAIN,
  shownLayers,
  startTestSettings,
  TEST_HOST,
} from './testing.ts';

const GENERAL = 'openatelier.settings/general';
// 下拉里换到的另一台主机（需求 0303）
const OTHER_HOST = hostIdSchema.parse('host-other');
const KEYS = 'openatelier.settings/shortcuts';
const PLUGINS = 'openatelier.settings/plugins';
// 测试组件都在 openatelier.test 名下：当成一个第三方插件，它的页挂自己的组件
const NOTES = 'openatelier.test';

// 主机组的页对着测试的本机 host
const HOST_LIST = `list ${JSON.stringify({ hostId: TEST_HOST })}`;

function level(name: string) {
  return { kind: LEVEL, target: { name } };
}

function levelLayer(name: string): string[] {
  return [`level-card ${JSON.stringify({ name, isOpen: false })}`];
}

// 两页系统组的（列表），一页主机组的（列表）
function setUp(options: { readonly host?: null } = {}) {
  const settings = startTestSettings(options);
  settings.registry.register(ownPage(GENERAL, { order: 10 }));
  settings.registry.register(ownPage(KEYS, { order: 20 }));
  settings.registry.register(ownPage(PLUGINS, { place: { kind: 'page', group: 'host' } }));
  return settings;
}

function notesTabs(tabs: readonly SettingsContribution[]): PluginSettingsTabs[] {
  return [{ pluginId: NOTES, kind: 'personal', name: '笔记', tabs }];
}

const NOTES_PAGE: SettingsContribution = {
  id: `${NOTES}/notes`,
  place: { kind: 'page', group: 'components' },
  title: '笔记',
  content: PLAIN,
};

describe('设置页：一页一串层（需求 0270）', () => {
  test('第一次打开在系统组的总览页；打开一页是它的第一层，关上再开还在原来那一层', async () => {
    const { page } = setUp();
    page.show();
    expect(page.getState()).toMatchObject({
      isOpen: true,
      where: { kind: 'overview', group: 'system' },
      layers: [],
    });
    await page.open(GENERAL);
    expect(page.getState().where).toEqual({ kind: 'page', pageId: GENERAL });
    expect(shownLayers(page)).toEqual([['list {}']]);
    page.close();
    page.show();
    expect(page.getState().where).toEqual({ kind: 'page', pageId: GENERAL });
  });

  test('往下开一层：只有最后一层露着，上面几层照常跑着、不撤（需求 0299）；关上设置才都暂停；从上一层换一项，后面的层撤掉', async () => {
    const settings = setUp();
    const { page, journal } = settings;
    await page.open(GENERAL);
    expect(await openFromLayer(settings, 0, level('一'))).toMatchObject({ status: 'opened' });
    await openFromLayer(settings, 1, level('二'));
    expect(shownLayers(page)).toEqual([['list {}'], levelLayer('一'), levelLayer('二')]);
    expect(journal).not.toContain('列表 暂停');
    expect(journal).not.toContain('列表 销毁');
    page.close();
    expect(journal.at(-1)).toBe('列表 暂停');
    page.show();
    expect(journal.at(-1)).toBe('列表 恢复');
    await openFromLayer(settings, 0, level('三'));
    expect(shownLayers(page)).toEqual([['list {}'], levelLayer('三')]);
    await vi.waitFor(() => expect(journal).toEqual(expect.arrayContaining(['一 销毁', '二 销毁'])));
  });

  test('从同一项再开一次是「已经开着」，不重建', async () => {
    const settings = setUp();
    await settings.page.open(GENERAL);
    await openFromLayer(settings, 0, level('一'));
    const before = settings.page.getState().layers[1];
    expect(await openFromLayer(settings, 0, level('一'))).toMatchObject({ status: 'focused' });
    expect(settings.page.getState().layers[1]).toBe(before);
  });

  test('回上一层撤掉最后一层；在第一层回到这一组的总览页；在总览页什么都不做', async () => {
    const settings = setUp();
    const { page, journal } = settings;
    await page.open(KEYS);
    await openFromLayer(settings, 0, level('一'));
    expect(page.back()).toBe(true);
    expect(shownLayers(page)).toEqual([['list {}']]);
    expect(journal).not.toContain('列表 暂停');
    await vi.waitFor(() => expect(journal).toContain('一 销毁'));
    expect(page.back()).toBe(true);
    expect(page.getState()).toMatchObject({ where: { kind: 'overview', group: 'system' } });
    await vi.waitFor(() => expect(journal).toContain('列表 销毁'));
    expect(page.back()).toBe(false);
  });

  test('退到第几层：点目录条前面那一节；0 是组的总览页', async () => {
    const settings = setUp();
    const { page } = settings;
    await page.open(PLUGINS);
    await openFromLayer(settings, 0, level('一'));
    await openFromLayer(settings, 1, level('二'));
    page.backTo(2);
    expect(shownLayers(page)).toEqual([[HOST_LIST], levelLayer('一')]);
    page.backTo(0);
    expect(page.getState().where).toEqual({ kind: 'overview', group: 'host' });
  });

  test('照一串打开请求开到底，提示交给最后一层；走不通停在前面、记日志、提示不交', async () => {
    const settings = setUp();
    const { page, journal, errors } = settings;
    await page.open(GENERAL, { path: [level('一'), level('二')], hints: { row: 3 } });
    expect(shownLayers(page)).toEqual([['list {}'], levelLayer('一'), levelLayer('二')]);
    expect(journal).toContain('二 reveal {"row":3}');
    await page.open(GENERAL, { path: [level('一'), { kind: NOWHERE, target: {} }], hints: 1 });
    expect(shownLayers(page)).toEqual([['list {}'], levelLayer('一')]);
    expect(errors.at(-1)).toContain(NOWHERE);
    expect(journal.filter((entry) => entry.includes('reveal 1'))).toEqual([]);
  });

  test('打开请求被拒：画布上用的跳转、没有组件能接', async () => {
    const settings = setUp();
    await settings.page.open(GENERAL);
    expect(await openFromLayer(settings, 0, { kind: ON_CANVAS, target: { name: '一' } })).toEqual({
      status: 'rejected',
      reason: 'wrong-place',
    });
    expect(await openFromLayer(settings, 0, { kind: NOWHERE, target: {} })).toEqual({
      status: 'rejected',
      reason: 'no-acceptor',
    });
    expect(shownLayers(settings.page)).toEqual([['list {}']]);
  });

  test('打开子页一次排好整条路：父页的第一层、子页的第一层；一节打不开', async () => {
    const { page, registry } = setUp();
    registry.register(ownPage(`${KEYS}-sub`, { place: { kind: 'subpage', parent: KEYS } }));
    await page.open(`${KEYS}-sub`);
    expect(page.getState().where).toEqual({ kind: 'page', pageId: KEYS });
    expect(page.getState().layers.map(({ entryId }) => entryId)).toEqual([KEYS, `${KEYS}-sub`]);
    registry.register(ownPage(`${KEYS}-section`, { place: { kind: 'section', page: KEYS } }));
    await expect(page.open(`${KEYS}-section`)).rejects.toThrow('一节');
    await expect(page.open('openatelier.settings/none')).rejects.toThrow('没有');
  });

  test('一页的第一层：自己的内容在上，插进来的节按 order 排在下面（没写的在后）', async () => {
    const { page, registry } = setUp();
    registry.register(
      ownPage('openatelier.settings/b', {
        place: { kind: 'section', page: GENERAL },
        content: PLAIN,
      }),
    );
    registry.register(
      ownPage('openatelier.settings/a', {
        place: { kind: 'section', page: GENERAL },
        content: PLAIN,
        order: 5,
      }),
    );
    await page.open(GENERAL);
    expect(page.getState().layers[0]?.contents.map(({ entryId }) => entryId)).toEqual([
      GENERAL,
      'openatelier.settings/a',
      'openatelier.settings/b',
    ]);
  });

  test('正看着的页插进来一节：第一层加上它，原来那份不重建', async () => {
    const { page, registry } = setUp();
    await page.open(GENERAL);
    const own = page.getState().layers[0]?.contents[0];
    registry.register(
      ownPage('openatelier.settings/extra', { place: { kind: 'section', page: GENERAL } }),
    );
    const contents = page.getState().layers[0]?.contents ?? [];
    expect(contents.map(({ entryId }) => entryId)).toEqual([GENERAL, 'openatelier.settings/extra']);
    expect(contents[0]).toBe(own);
  });
});

describe('设置页：主机组的页、撤掉的页（需求 0270）', () => {
  test('主机组的页对着本机 host：内容的参数带它的 id', async () => {
    const { page, components } = setUp();
    const mount = vi.spyOn(components.components, 'mount');
    await page.open(PLUGINS);
    expect(mount).toHaveBeenLastCalledWith(
      expect.objectContaining({ params: { hostId: TEST_HOST } }),
    );
  });

  test('本机 host 还没连上：主机组的页不挂内容（不叫醒插件），连上了再挂', async () => {
    const settings = setUp({ host: null });
    const { page, host } = settings;
    await page.open(PLUGINS);
    expect(page.getState().layers[0]).toMatchObject({ isWaitingForHost: true, contents: [] });
    host.set(TEST_HOST);
    expect(page.getState().layers[0]).toMatchObject({ isWaitingForHost: false });
    expect(shownLayers(page)).toEqual([[HOST_LIST]]);
  });

  test('本机断着时开到主机组页的深处（点搜索结果）：不记错误；连上以后接着开到底，提示交给最后一层（一审 S12）', async () => {
    const settings = setUp({ host: null });
    const { page, host, journal, errors } = settings;
    await page.open(PLUGINS, { path: [level('一')], hints: { row: 3 } });
    expect(errors).toEqual([]);
    expect(page.getState().layers).toMatchObject([{ isWaitingForHost: true, contents: [] }]);
    host.set(TEST_HOST);
    expect(shownLayers(page)).toEqual([[HOST_LIST], levelLayer('一')]);
    await vi.waitFor(() => expect(journal).toContain('一 reveal {"row":3}'));
    expect(errors).toEqual([]);
  });

  test('本机断着、主机组的页挂着内容时插进来一节：整层先等着，不给它挂不带 hostId 的参数；连上了一起挂（一审 S12）', async () => {
    const settings = setUp();
    const { page, host, registry } = settings;
    await page.open(PLUGINS);
    host.set(null);
    registry.register({
      id: `${PLUGINS}-extra`,
      place: { kind: 'section', page: PLUGINS },
      title: '插进来的一节',
      content: PLAIN,
    });
    expect(page.getState().layers).toMatchObject([{ isWaitingForHost: true, contents: [] }]);
    host.set(TEST_HOST);
    expect(shownLayers(page)).toEqual([
      [HOST_LIST, `plain ${JSON.stringify({ hostId: TEST_HOST })}`],
    ]);
  });

  test('正看着主机组的页时换了一台：那一页从第一层用新那台的 id 重开，往下开的层收掉；断线不算换台（需求 0303）', async () => {
    const settings = setUp();
    const { page, host } = settings;
    await page.open(PLUGINS, { path: [level('一')] });
    expect(shownLayers(page)).toEqual([[HOST_LIST], levelLayer('一')]);
    host.set(null);
    host.set(TEST_HOST);
    expect(shownLayers(page)).toEqual([[HOST_LIST], levelLayer('一')]);
    const mount = vi.spyOn(settings.components.components, 'mount');
    host.select(OTHER_HOST);
    expect(page.getState().layers).toHaveLength(1);
    expect(mount).toHaveBeenLastCalledWith(
      expect.objectContaining({ params: { hostId: OTHER_HOST } }),
    );
  });

  test('插件的页停用、卸载时撤掉：正看着就回到它那一组的总览页，说一句是哪一页；关着的设置不打开', async () => {
    const settings = setUp();
    const { page, source, journal } = settings;
    source.set(notesTabs([{ ...NOTES_PAGE, content: 'openatelier.test/list' }]));
    await page.open(NOTES_PAGE.id);
    await openFromLayer(settings, 0, level('一'));
    page.close();
    source.set([]);
    expect(page.getState()).toEqual({
      isOpen: false,
      where: { kind: 'overview', group: 'components' },
      layers: [],
      withdrawn: { title: '笔记', ownerId: NOTES },
    });
    await vi.waitFor(() =>
      expect(journal).toEqual(expect.arrayContaining(['一 销毁', '列表 销毁'])),
    );
    await page.open(GENERAL);
    expect(page.getState().withdrawn).toBeNull();
  });
});
