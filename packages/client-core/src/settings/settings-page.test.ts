import { describe, expect, test, vi } from 'vitest';
import {
  createMemoryLockHub,
  createMemoryPage,
  createMemoryStorageHub,
} from '../storage/memory-platform.ts';
import {
  installSettings,
  LEVEL,
  listComponent,
  NOWHERE,
  ON_CANVAS,
  openFromColumn,
  settingsModelAt,
  settingsTab,
  shownCards,
  startSettingsWorkbench,
} from './testing.ts';
import { testRegistryEntryOf } from '../plugins/testing.ts';
import { TEST_VIEW } from '../routing/testing.ts';
import { isTabActive } from '../runtime/testing.ts';

const SYSTEM = 'openatelier.settings';
const GENERAL = 'openatelier.settings/general';
const KEYS = 'openatelier.settings/shortcuts';

async function setUp() {
  const setup = await startSettingsWorkbench();
  await installSettings(setup.root, {
    name: SYSTEM,
    tabs: [
      settingsTab(GENERAL),
      settingsTab(KEYS, { initialPath: () => [{ kind: LEVEL, target: { name: '外壳' } }] }),
    ],
  });
  return setup;
}

function level(name: string) {
  return { kind: LEVEL, target: { name } };
}

function levelCard(name: string): string {
  return `level-card ${JSON.stringify({ name, isOpen: false })}`;
}

describe('设置页：打开和离开（需求 0048）', () => {
  test('第一次打开停在第一个系统页签，照它写的摆卡，参数是 {}', async () => {
    const { runtime } = await setUp();
    expect(runtime.settings.getState()).toMatchObject({ isOpen: false });
    runtime.settings.show();
    expect(runtime.settings.getState()).toMatchObject({ isOpen: true, activeTabId: GENERAL });
    expect(shownCards(runtime)).toEqual([['list {}']]);
    expect(runtime.settings.getState().columns[0]?.width).toBe('detail');
  });

  test('没开着时再关一次什么都不做，不惊动界面', async () => {
    const { runtime } = await setUp();
    const listener = vi.fn<() => void>();
    runtime.settings.subscribe(listener);
    runtime.settings.close();
    expect(listener).not.toHaveBeenCalled();
  });

  test('一个页签都没登记也能打开；后来登记了就停在第一个上', async () => {
    const { root, runtime } = await startSettingsWorkbench();
    runtime.settings.show();
    expect(runtime.settings.getState()).toEqual({ isOpen: true, activeTabId: null, columns: [] });
    await installSettings(root, { name: SYSTEM, tabs: [settingsTab(GENERAL)] });
    expect(runtime.settings.getState().activeTabId).toBe(GENERAL);
    expect(shownCards(runtime)).toEqual([['list {}']]);
  });

  test('离开只暂停：卡和模型都在，再打开还在原来的页签', async () => {
    const { runtime, journal } = await setUp();
    await runtime.settings.open(KEYS);
    await openFromColumn(runtime, 0, level('agent对话树'));
    const list = await settingsModelAt(runtime, 0);
    expect(list.isActive).toBe(true);

    runtime.settings.close();
    expect(runtime.settings.getState().isOpen).toBe(false);
    expect(list.isActive).toBe(false);

    runtime.settings.toggle();
    expect(runtime.settings.getState()).toMatchObject({ isOpen: true, activeTabId: KEYS });
    expect(shownCards(runtime)).toEqual([['list {}'], [levelCard('agent对话树')]]);
    expect(await settingsModelAt(runtime, 0)).toBe(list);
    expect(list.isActive).toBe(true);
    expect(journal).not.toContain('列表 销毁');
  });

  test('设置开着时画布上的页签是暂停的，回去就恢复；画布存下来的布局不变', async () => {
    const { runtime } = await setUp();
    const canvasId = runtime.canvasList.getState().activeCanvasId;
    const canvas = canvasId === null ? undefined : runtime.canvas(canvasId);
    const created = await canvas?.dispatch('createCard', {
      view: TEST_VIEW,
      tab: { kind: 'content', component: 'openatelier.test/list', params: {} },
      size: { w: 6, h: 6 },
      at: { x: 0, y: 0 },
    });
    if (canvasId === null || canvas === undefined || created === undefined) {
      throw new Error('画布没打开');
    }
    runtime.setVisibleCards(canvasId, [created.cardId]);
    await vi.waitFor(() => expect(isTabActive(runtime, created.tabId)).toBe(true));
    const layout = canvas.getState();

    await runtime.settings.open(KEYS);
    expect(isTabActive(runtime, created.tabId)).toBe(false);
    await openFromColumn(runtime, 0, level('agent对话树'));
    expect(canvas.getState()).toBe(layout);

    runtime.settings.close();
    expect(isTabActive(runtime, created.tabId)).toBe(true);
  });

  test('换页签时原来那个页签的卡留着、暂停', async () => {
    const { runtime } = await setUp();
    await runtime.settings.open(GENERAL);
    const general = await settingsModelAt(runtime, 0);
    await runtime.settings.open(KEYS);
    expect(general.isActive).toBe(false);
    await runtime.settings.open(GENERAL);
    expect(await settingsModelAt(runtime, 0)).toBe(general);
    expect(general.isActive).toBe(true);
  });
});

describe('设置页：往右开下一张', () => {
  test('在发起的卡右边开，原来右边的都收掉、模型销毁；宽度照 opens 写的，不写是 form', async () => {
    const { runtime, journal } = await setUp();
    await runtime.settings.open(GENERAL);
    await openFromColumn(runtime, 0, level('一'));
    await openFromColumn(runtime, 1, level('二'));
    await openFromColumn(runtime, 2, level('三'));
    expect(shownCards(runtime)).toEqual([
      ['list {}'],
      [levelCard('一')],
      [levelCard('二')],
      [levelCard('三')],
    ]);
    const widths = runtime.settings.getState().columns.map((column) => column.width);
    expect(widths).toEqual(['detail', 'list', 'form', 'form']);

    const result = await openFromColumn(runtime, 0, level('另一个'));
    const opened = runtime.settings.getState().columns[1]?.cards[0];
    expect(result).toEqual({ status: 'opened', cardId: opened?.id, tabId: opened?.contentId });
    expect(shownCards(runtime)).toEqual([['list {}'], [levelCard('另一个')]]);
    await vi.waitFor(() =>
      expect(journal.filter((line) => line.endsWith('销毁')).toSorted()).toEqual(
        ['一 销毁', '二 销毁', '三 销毁'].toSorted(),
      ),
    );
  });

  test('右边已经是同一个东西就不重开，后面的卡也留着，只调 reveal；按 params 规范化后比', async () => {
    const { runtime, journal } = await setUp();
    await runtime.settings.open(GENERAL);
    await openFromColumn(runtime, 0, level('一'));
    await openFromColumn(runtime, 1, level('二'));
    const before = runtime.settings.getState().columns;
    const again = await openFromColumn(runtime, 0, {
      kind: LEVEL,
      target: { isOpen: false, name: '一' },
    });
    expect(again).toMatchObject({ status: 'focused', cardId: before[1]?.cards[0]?.id });
    expect(shownCards(runtime)).toEqual([['list {}'], [levelCard('一')], [levelCard('二')]]);
    await vi.waitFor(() =>
      expect(journal.filter((line) => line === '一 reveal null')).toHaveLength(2),
    );
  });

  test('知道右边开着的是不是这个东西：列表拿它标出当前项', async () => {
    const { runtime } = await setUp();
    await runtime.settings.open(GENERAL);
    await openFromColumn(runtime, 0, level('一'));
    const listId = runtime.settings.getState().columns[0]?.cards[0]?.id;
    if (listId === undefined) {
      throw new Error('没有列表');
    }
    expect(runtime.settings.isOpenNext(listId, level('一'))).toBe(true);
    expect(runtime.settings.isOpenNext(listId, level('二'))).toBe(false);
    expect(runtime.settings.isOpenNext(listId, { kind: NOWHERE, target: { name: '一' } })).toBe(
      false,
    );
    runtime.settings.closeLastCard();
    expect(runtime.settings.isOpenNext(listId, level('一'))).toBe(false);
  });

  test('没在 opens 里声明、没人能接、声明的是画布上用的跳转：都拒掉，卡不变', async () => {
    const { runtime, errors } = await setUp();
    await runtime.settings.open(GENERAL);
    const rejected = vi.fn<(reason: string) => void>();
    runtime.settings.subscribeOpens((event) => {
      if (event.status === 'rejected') {
        rejected(event.reason);
      }
    });
    const target = { name: '一' };
    const undeclared = { kind: 'openatelier.test/unknown', target };
    expect(await openFromColumn(runtime, 0, undeclared)).toEqual({
      status: 'rejected',
      reason: 'undeclared-kind',
    });
    expect(await openFromColumn(runtime, 0, { kind: ON_CANVAS, target })).toEqual({
      status: 'rejected',
      reason: 'wrong-place',
    });
    expect(await openFromColumn(runtime, 0, { kind: NOWHERE, target })).toEqual({
      status: 'rejected',
      reason: 'no-acceptor',
    });
    expect(shownCards(runtime)).toEqual([['list {}']]);
    expect(rejected.mock.calls.flat()).toEqual(['undeclared-kind', 'wrong-place', 'no-acceptor']);
    expect(errors).toHaveLength(2);
  });

  test('画布上的卡用 next 打开也拒掉：它只在设置里有效', async () => {
    const { runtime, errors } = await setUp();
    const canvasId = runtime.canvasList.getState().activeCanvasId;
    const canvas = canvasId === null ? undefined : runtime.canvas(canvasId);
    const created = await canvas?.dispatch('createCard', {
      view: TEST_VIEW,
      tab: { kind: 'content', component: 'openatelier.test/list', params: {} },
      size: { w: 6, h: 6 },
    });
    const tabId = created?.tabId;
    if (canvas === undefined || tabId === undefined) {
      throw new Error('画布没打开');
    }
    await vi.waitFor(() => expect(runtime.componentHost.content(tabId)?.status).toBe('ready'));
    const content = runtime.componentHost.content(tabId);
    const model = content?.status === 'ready' ? content.model : undefined;
    await expect(model?.dispatch('open', level('一'))).resolves.toEqual({
      status: 'rejected',
      reason: 'wrong-place',
    });
    expect(canvas.getState().cards).toHaveLength(1);
    expect(errors).toHaveLength(1);
  });

  test('模型在别的页签里看着的时候才回来的打开请求，开在它自己的页签里', async () => {
    const { runtime } = await setUp();
    await runtime.settings.open(GENERAL);
    const general = await settingsModelAt(runtime, 0);
    await runtime.settings.open(KEYS);
    const arrived = vi.fn<(status: string) => void>();
    runtime.settings.subscribeOpens((event) => arrived(event.status));
    await general.dispatch('open', level('一'));
    expect(shownCards(runtime)).toEqual([['list {}'], [levelCard('外壳')]]);
    expect(arrived).not.toHaveBeenCalled();
    await runtime.settings.open(GENERAL);
    expect(shownCards(runtime)).toEqual([['list {}'], [levelCard('一')]]);
  });

  test('locate 找这个页签里已经开着它的卡，focus 通知界面露出它；别处的卡找不到', async () => {
    const { runtime } = await setUp();
    await runtime.settings.open(GENERAL);
    await openFromColumn(runtime, 0, level('一'));
    const [listColumn, levelColumn] = runtime.settings.getState().columns;
    const list = listColumn?.cards[0];
    const opened = levelColumn?.cards[0];
    if (list === undefined || opened === undefined) {
      throw new Error('卡没开出来');
    }
    const location = { cardId: opened.id, tabId: opened.contentId };
    expect(runtime.settings.locate(list.id, level('一'))).toEqual([location]);
    expect(runtime.settings.locate(list.id, level('二'))).toEqual([]);

    const arrivals: string[] = [];
    runtime.settings.subscribeOpens((event) => {
      if (event.status === 'arrived') {
        arrivals.push(event.cardId);
      }
    });
    expect(runtime.settings.focus(list.id, location)).toEqual({ status: 'focused', ...location });
    expect(arrivals).toEqual([opened.id]);
    runtime.settings.closeLastCard();
    expect(runtime.settings.focus(list.id, location)).toEqual({
      status: 'rejected',
      reason: 'not-found',
    });
  });
});

describe('设置页：起始的样子和路径', () => {
  test('initialPath 接着往右开；Esc 只收后来点开的，收到起始的样子就收不动了', async () => {
    const { runtime, journal } = await setUp();
    await runtime.settings.open(KEYS);
    expect(shownCards(runtime)).toEqual([['list {}'], [levelCard('外壳')]]);
    expect(runtime.settings.closeLastCard()).toBe(false);

    await openFromColumn(runtime, 1, level('改一条'));
    expect(runtime.settings.closeLastCard()).toBe(true);
    expect(shownCards(runtime)).toEqual([['list {}'], [levelCard('外壳')]]);
    await vi.waitFor(() => expect(journal).toContain('改一条 销毁'));
    expect(runtime.settings.closeLastCard()).toBe(false);
  });

  test('从别处打开到某一张：从起始的卡依次往右开，提示只交给最后那张', async () => {
    const { runtime, journal } = await setUp();
    await runtime.settings.open(KEYS, {
      path: [level('agent对话树'), level('搜索')],
      hints: { row: 'search' },
    });
    expect(runtime.settings.getState()).toMatchObject({ isOpen: true, activeTabId: KEYS });
    expect(shownCards(runtime)).toEqual([
      ['list {}'],
      [levelCard('agent对话树')],
      [levelCard('搜索')],
    ]);
    await vi.waitFor(() => expect(journal).toContain('搜索 reveal {"row":"search"}'));
    expect(journal).not.toContain('agent对话树 reveal {"row":"search"}');
  });

  test('路径是空的：提示交给起始的、有 reveal 的每一张，没有的跳过', async () => {
    const { root, runtime, journal, errors } = await setUp();
    await installSettings(root, {
      name: 'alice.board',
      tabs: [
        settingsTab('alice.board/settings-tab', {
          columns: [
            { width: 'detail', components: ['openatelier.test/plain'] },
            { width: 'form', components: ['openatelier.test/list', 'openatelier.test/plain'] },
          ],
        }),
      ],
    });
    await runtime.settings.open('alice.board/settings-tab', { hints: { row: 'density' } });
    expect(shownCards(runtime)).toEqual([['plain {}'], ['list {}', 'plain {}']]);
    await vi.waitFor(() => expect(journal).toContain('列表 reveal {"row":"density"}'));
    expect(errors).toEqual([]);
  });

  test('没有这个页签：打开失败，设置不动', async () => {
    const { runtime } = await setUp();
    await expect(runtime.settings.open('bob.build/settings-tab')).rejects.toThrow(
      '没有设置页签 bob.build/settings-tab',
    );
    expect(runtime.settings.getState().isOpen).toBe(false);
  });

  test('路径里有一步走不通：记日志，停在它前面，提示不交给中间那张；initialPath 抛错也只是不往右开', async () => {
    const { root, runtime, errors, journal } = await setUp();
    await runtime.settings.open(GENERAL, {
      path: [level('一'), { kind: NOWHERE, target: {} }, level('二')],
      hints: { row: 'second' },
    });
    expect(shownCards(runtime)).toEqual([['list {}'], [levelCard('一')]]);
    expect(errors).toHaveLength(1);
    expect(journal).toContain('一 reveal null');
    expect(journal.filter((line) => line.includes('second'))).toEqual([]);

    await installSettings(root, {
      name: 'bob.build',
      tabs: [
        settingsTab('bob.build/settings-tab', {
          initialPath: () => {
            throw new Error('算不出来');
          },
        }),
      ],
    });
    await runtime.settings.open('bob.build/settings-tab');
    expect(shownCards(runtime)).toEqual([['list {}']]);
    expect(errors).toHaveLength(2);
  });

  test('路径里的 target 不合接收组件的参数：跟走不通一样，一步都没走成时提示也不交给起始的卡', async () => {
    const { runtime, errors, journal } = await setUp();
    const path = [{ kind: LEVEL, target: { name: 1 } }];
    await runtime.settings.open(GENERAL, { path, hints: { row: 'second' } });
    expect(shownCards(runtime)).toEqual([['list {}']]);
    expect(errors).toHaveLength(1);
    expect(journal.filter((line) => line.includes('second'))).toEqual([]);
  });
});

describe('设置页：插件装上、卸掉，卡出错', () => {
  test('插件卸掉：页签没了、它开着的卡都销毁，正看着的回到第一个系统页签', async () => {
    const { root, runtime, journal } = await setUp();
    const unload = await installSettings(root, {
      name: 'bob.build',
      tabs: [settingsTab('bob.build/settings-tab')],
    });
    await runtime.settings.open('bob.build/settings-tab');
    await openFromColumn(runtime, 0, level('一'));
    await unload();
    expect(runtime.settings.getState()).toMatchObject({ isOpen: true, activeTabId: GENERAL });
    expect(shownCards(runtime)).toEqual([['list {}']]);
    await vi.waitFor(() => expect(journal).toContain('一 销毁'));
    expect(journal).toContain('列表 销毁');
  });

  test('组件没登记：那张卡打不开；登记上了就重新建', async () => {
    const { root, runtime } = await startSettingsWorkbench();
    await installSettings(root, {
      name: SYSTEM,
      tabs: [
        settingsTab(GENERAL, {
          columns: [{ width: 'form', components: ['carol.regex/form', 'openatelier.test/plain'] }],
        }),
      ],
    });
    runtime.settings.show();
    const [missing, plain] = runtime.settings.getState().columns[0]?.cards ?? [];
    if (missing === undefined || plain === undefined) {
      throw new Error('卡没摆出来');
    }
    expect(runtime.componentHost.content(missing.contentId)?.status).toBe('missing-component');
    await vi.waitFor(() =>
      expect(runtime.componentHost.content(plain.contentId)?.status).toBe('ready'),
    );
  });

  test('组件没挂上的卡跟着插件表换占位：注册表后到就触发（不请主机），起不来、起好了却没登记都跟着写（需求 0255）', async () => {
    const { root, runtime } = await startSettingsWorkbench();
    await installSettings(root, {
      name: SYSTEM,
      tabs: [
        settingsTab(GENERAL, { columns: [{ width: 'form', components: ['carol.regex/form'] }] }),
      ],
    });
    runtime.settings.show();
    const card = runtime.settings.getState().columns[0]?.cards[0];
    if (card === undefined) {
      throw new Error('卡没摆出来');
    }
    expect(runtime.componentHost.content(card.contentId)?.status).toBe('missing-component');
    const requests = vi.fn<(condition: string, hostIds: readonly string[]) => void>();
    runtime.pluginTable.onRequest(requests);
    const entry = testRegistryEntryOf({
      id: 'carol.regex',
      components: ['carol.regex/form'],
      apply: () => undefined,
    });
    runtime.pluginTable.apply([{ entry, hostId: null }]);
    expect(requests).toHaveBeenCalledWith('component:carol.regex/form', []);
    expect(runtime.componentHost.content(card.contentId)?.status).toBe('plugin-starting');
    const diagnostic = { code: 'apply-failed', params: { message: '坏了' } };
    runtime.pluginTable.setPageStatus(entry.id, { phase: 'failed', diagnostic });
    expect(runtime.componentHost.content(card.contentId)).toMatchObject({
      status: 'plugin-failed',
      diagnostic,
    });
    // 起好了却没登记它：算结束，等这张卡的不再挂着
    runtime.pluginTable.setPageStatus(entry.id, { phase: 'started' });
    expect(runtime.componentHost.content(card.contentId)?.status).toBe('component-unregistered');
    await expect(runtime.componentHost.whenReady(card.contentId)).resolves.toBeUndefined();
  });

  test('组件跟着插件卸掉：开着的那张变成打不开，再装上又好了', async () => {
    const { root, runtime, journal, unloadComponents } = await setUp();
    await runtime.settings.open(GENERAL);
    await settingsModelAt(runtime, 0);
    const contentId = runtime.settings.getState().columns[0]?.cards[0]?.contentId;
    if (contentId === undefined) {
      throw new Error('卡没摆出来');
    }
    await unloadComponents();
    expect(runtime.componentHost.content(contentId)?.status).toBe('missing-component');
    await vi.waitFor(() => expect(journal).toContain('列表 销毁'));
    await installSettings(root, { name: 'openatelier.test', components: [listComponent(journal)] });
    await vi.waitFor(() => expect(runtime.componentHost.content(contentId)?.status).toBe('ready'));
    expect(isTabActive(runtime, contentId)).toBe(true);
  });

  test('模型建不起来只影响那一张，能重试', async () => {
    const { runtime, errors } = await setUp();
    await runtime.settings.open(GENERAL);
    expect(await openFromColumn(runtime, 0, level('坏的'))).toMatchObject({ status: 'opened' });
    const contentId = runtime.settings.getState().columns[1]?.cards[0]?.contentId;
    if (contentId === undefined) {
      throw new Error('卡没开出来');
    }
    expect(runtime.componentHost.content(contentId)?.status).toBe('failed');
    expect(errors).toHaveLength(1);
    runtime.componentHost.retry(contentId);
    expect(runtime.componentHost.content(contentId)?.status).toBe('loading');
    await vi.waitFor(() => expect(runtime.componentHost.content(contentId)?.status).toBe('failed'));
    expect((await settingsModelAt(runtime, 0)).isActive).toBe(true);
  });

  test('卡还没建好就被收掉：建好的模型没人要，销毁', async () => {
    const { runtime, journal } = await setUp();
    await runtime.settings.open(GENERAL);
    const list = await settingsModelAt(runtime, 0);
    const opening = list.dispatch('open', level('一'));
    await vi.waitFor(() => expect(shownCards(runtime)).toHaveLength(2));
    runtime.settings.closeLastCard();
    await opening;
    expect(shownCards(runtime)).toEqual([['list {}']]);
    await vi.waitFor(() => expect(journal).toContain('一 销毁'));
  });
});

describe('设置页：画布只读时', () => {
  test('另一个页面在编辑画布，设置照样能往右开：它不写画布', async () => {
    const hubs = { storage: createMemoryStorageHub(), locks: createMemoryLockHub() };
    await startSettingsWorkbench(createMemoryPage(hubs));
    const { root, runtime } = await startSettingsWorkbench(createMemoryPage(hubs));
    expect(runtime.persistence.isReadOnly()).toBe(true);
    await installSettings(root, { name: SYSTEM, tabs: [settingsTab(GENERAL)] });
    runtime.settings.show();
    expect(await openFromColumn(runtime, 0, level('一'))).toMatchObject({ status: 'opened' });
  });
});
