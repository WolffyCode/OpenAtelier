import { describe, expect, test, vi } from 'vitest';
import {
  LEVEL,
  NOWHERE,
  ON_CANVAS,
  openFromColumn,
  settingsModelAt,
  settingsTab,
  shownCards,
  startTestSettings,
} from './testing.ts';

const GENERAL = 'openatelier.settings/general';
const KEYS = 'openatelier.settings/shortcuts';

// 两个系统页签：一张列表；同一张列表，起始就往右开到「外壳」
function setUp() {
  const settings = startTestSettings();
  settings.tabs.register({ definition: settingsTab(GENERAL), order: 1 });
  settings.tabs.register({
    definition: settingsTab(KEYS, {
      initialPath: () => [{ kind: LEVEL, target: { name: '外壳' } }],
    }),
    order: 2,
  });
  return settings;
}

function level(name: string) {
  return { kind: LEVEL, target: { name } };
}

function levelCard(name: string): string {
  return `level-card ${JSON.stringify({ name, isOpen: false })}`;
}

describe('设置页：打开和离开（需求 0048）', () => {
  test('第一次打开停在第一个系统页签，照它写的摆卡，参数是 {}', async () => {
    const settings = setUp();
    const { page } = settings;
    expect(page.getState()).toMatchObject({ isOpen: false });
    page.show();
    expect(page.getState()).toMatchObject({ isOpen: true, activeTabId: GENERAL });
    expect(shownCards(page)).toEqual([['list {}']]);
    expect(page.getState().columns[0]?.width).toBe('detail');
  });

  test('没开着时再关一次什么都不做，不惊动界面', async () => {
    const settings = setUp();
    const { page } = settings;
    const listener = vi.fn<() => void>();
    page.subscribe(listener);
    page.close();
    expect(listener).not.toHaveBeenCalled();
  });

  test('一个页签都没登记也能打开；后来登记了就停在第一个上', async () => {
    const { page, tabs } = startTestSettings();
    page.show();
    expect(page.getState()).toEqual({ isOpen: true, activeTabId: null, columns: [] });
    tabs.register({ definition: settingsTab(GENERAL), order: 1 });
    expect(page.getState().activeTabId).toBe(GENERAL);
    expect(shownCards(page)).toEqual([['list {}']]);
  });

  test('离开只暂停：卡和模型都在，再打开还在原来的页签', async () => {
    const settings = setUp();
    const { page, journal } = settings;
    await page.open(KEYS);
    await openFromColumn(settings, 0, level('agent对话树'));
    const list = await settingsModelAt(settings, 0);
    expect(list.isActive).toBe(true);

    page.close();
    expect(page.getState().isOpen).toBe(false);
    expect(list.isActive).toBe(false);

    page.toggle();
    expect(page.getState()).toMatchObject({ isOpen: true, activeTabId: KEYS });
    expect(shownCards(page)).toEqual([['list {}'], [levelCard('agent对话树')]]);
    expect(await settingsModelAt(settings, 0)).toBe(list);
    expect(list.isActive).toBe(true);
    expect(journal).not.toContain('列表 销毁');
  });

  test('换页签时原来那个页签的卡留着、暂停', async () => {
    const settings = setUp();
    const { page } = settings;
    await page.open(GENERAL);
    const general = await settingsModelAt(settings, 0);
    await page.open(KEYS);
    expect(general.isActive).toBe(false);
    await page.open(GENERAL);
    expect(await settingsModelAt(settings, 0)).toBe(general);
    expect(general.isActive).toBe(true);
  });
});

describe('设置页：往右开下一张', () => {
  test('在发起的卡右边开，原来右边的都收掉、模型销毁；宽度照 opens 写的，不写是 form', async () => {
    const settings = setUp();
    const { page, journal } = settings;
    await page.open(GENERAL);
    await openFromColumn(settings, 0, level('一'));
    await openFromColumn(settings, 1, level('二'));
    await openFromColumn(settings, 2, level('三'));
    expect(shownCards(page)).toEqual([
      ['list {}'],
      [levelCard('一')],
      [levelCard('二')],
      [levelCard('三')],
    ]);
    const widths = page.getState().columns.map((column) => column.width);
    expect(widths).toEqual(['detail', 'list', 'form', 'form']);

    const result = await openFromColumn(settings, 0, level('另一个'));
    const opened = page.getState().columns[1]?.cards[0];
    expect(result).toEqual({ status: 'opened', cardId: opened?.id, tabId: opened?.contentId });
    expect(shownCards(page)).toEqual([['list {}'], [levelCard('另一个')]]);
    await vi.waitFor(() =>
      expect(journal.filter((line) => line.endsWith('销毁')).toSorted()).toEqual(
        ['一 销毁', '二 销毁', '三 销毁'].toSorted(),
      ),
    );
  });

  test('右边已经是同一个东西就不重开，后面的卡也留着，只调 reveal；按 params 规范化后比', async () => {
    const settings = setUp();
    const { page, journal } = settings;
    await page.open(GENERAL);
    await openFromColumn(settings, 0, level('一'));
    await openFromColumn(settings, 1, level('二'));
    const before = page.getState().columns;
    const again = await openFromColumn(settings, 0, {
      kind: LEVEL,
      target: { isOpen: false, name: '一' },
    });
    expect(again).toMatchObject({ status: 'focused', cardId: before[1]?.cards[0]?.id });
    expect(shownCards(page)).toEqual([['list {}'], [levelCard('一')], [levelCard('二')]]);
    await vi.waitFor(() =>
      expect(journal.filter((line) => line === '一 reveal null')).toHaveLength(2),
    );
  });

  test('知道右边开着的是不是这个东西：列表拿它标出当前项', async () => {
    const settings = setUp();
    const { page } = settings;
    await page.open(GENERAL);
    await openFromColumn(settings, 0, level('一'));
    const listId = page.getState().columns[0]?.cards[0]?.id;
    if (listId === undefined) {
      throw new Error('没有列表');
    }
    expect(page.isOpenNext(listId, level('一'))).toBe(true);
    expect(page.isOpenNext(listId, level('二'))).toBe(false);
    expect(page.isOpenNext(listId, { kind: NOWHERE, target: { name: '一' } })).toBe(false);
    page.closeLastCard();
    expect(page.isOpenNext(listId, level('一'))).toBe(false);
  });

  test('没在 opens 里声明、没人能接、声明的是画布上用的跳转：都拒掉，卡不变', async () => {
    const settings = setUp();
    const { page, errors } = settings;
    await page.open(GENERAL);
    const rejected = vi.fn<(reason: string) => void>();
    page.subscribeOpens((event) => {
      if (event.status === 'rejected') {
        rejected(event.reason);
      }
    });
    const target = { name: '一' };
    const undeclared = { kind: 'openatelier.test/unknown', target };
    expect(await openFromColumn(settings, 0, undeclared)).toEqual({
      status: 'rejected',
      reason: 'undeclared-kind',
    });
    expect(await openFromColumn(settings, 0, { kind: ON_CANVAS, target })).toEqual({
      status: 'rejected',
      reason: 'wrong-place',
    });
    expect(await openFromColumn(settings, 0, { kind: NOWHERE, target })).toEqual({
      status: 'rejected',
      reason: 'no-acceptor',
    });
    expect(shownCards(page)).toEqual([['list {}']]);
    expect(rejected.mock.calls.flat()).toEqual(['undeclared-kind', 'wrong-place', 'no-acceptor']);
    expect(errors).toHaveLength(2);
  });

  test('模型在别的页签里看着的时候才回来的打开请求，开在它自己的页签里', async () => {
    const settings = setUp();
    const { page } = settings;
    await page.open(GENERAL);
    const general = await settingsModelAt(settings, 0);
    await page.open(KEYS);
    const arrived = vi.fn<(status: string) => void>();
    page.subscribeOpens((event) => arrived(event.status));
    await general.dispatch('open', level('一'));
    expect(shownCards(page)).toEqual([['list {}'], [levelCard('外壳')]]);
    expect(arrived).not.toHaveBeenCalled();
    await page.open(GENERAL);
    expect(shownCards(page)).toEqual([['list {}'], [levelCard('一')]]);
  });

  test('locate 找这个页签里已经开着它的卡，focus 通知界面露出它；别处的卡找不到', async () => {
    const settings = setUp();
    const { page } = settings;
    await page.open(GENERAL);
    await openFromColumn(settings, 0, level('一'));
    const [listColumn, levelColumn] = page.getState().columns;
    const list = listColumn?.cards[0];
    const opened = levelColumn?.cards[0];
    if (list === undefined || opened === undefined) {
      throw new Error('卡没开出来');
    }
    const location = { cardId: opened.id, tabId: opened.contentId };
    expect(page.locate(list.id, level('一'))).toEqual([location]);
    expect(page.locate(list.id, level('二'))).toEqual([]);

    const arrivals: string[] = [];
    page.subscribeOpens((event) => {
      if (event.status === 'arrived') {
        arrivals.push(event.cardId);
      }
    });
    expect(page.focus(list.id, location)).toEqual({ status: 'focused', ...location });
    expect(arrivals).toEqual([opened.id]);
    page.closeLastCard();
    expect(page.focus(list.id, location)).toEqual({
      status: 'rejected',
      reason: 'not-found',
    });
  });
});

describe('设置页：起始的样子和路径', () => {
  test('initialPath 接着往右开；Esc 只收后来点开的，收到起始的样子就收不动了', async () => {
    const settings = setUp();
    const { page, journal } = settings;
    await page.open(KEYS);
    expect(shownCards(page)).toEqual([['list {}'], [levelCard('外壳')]]);
    expect(page.closeLastCard()).toBe(false);

    await openFromColumn(settings, 1, level('改一条'));
    expect(page.closeLastCard()).toBe(true);
    expect(shownCards(page)).toEqual([['list {}'], [levelCard('外壳')]]);
    await vi.waitFor(() => expect(journal).toContain('改一条 销毁'));
    expect(page.closeLastCard()).toBe(false);
  });

  test('从别处打开到某一张：从起始的卡依次往右开，提示只交给最后那张', async () => {
    const settings = setUp();
    const { page, journal } = settings;
    await page.open(KEYS, {
      path: [level('agent对话树'), level('搜索')],
      hints: { row: 'search' },
    });
    expect(page.getState()).toMatchObject({ isOpen: true, activeTabId: KEYS });
    expect(shownCards(page)).toEqual([
      ['list {}'],
      [levelCard('agent对话树')],
      [levelCard('搜索')],
    ]);
    await vi.waitFor(() => expect(journal).toContain('搜索 reveal {"row":"search"}'));
    expect(journal).not.toContain('agent对话树 reveal {"row":"search"}');
  });

  test('路径是空的：提示交给起始的、有 reveal 的每一张，没有的跳过', async () => {
    const settings = setUp();
    const { page, tabs, journal, errors } = settings;
    tabs.register({
      definition: settingsTab('alice.board/settings-tab', {
        columns: [
          { width: 'detail', components: ['openatelier.test/plain'] },
          { width: 'form', components: ['openatelier.test/list', 'openatelier.test/plain'] },
        ],
      }),
      order: 3,
    });
    await page.open('alice.board/settings-tab', { hints: { row: 'density' } });
    expect(shownCards(page)).toEqual([['plain {}'], ['list {}', 'plain {}']]);
    await vi.waitFor(() => expect(journal).toContain('列表 reveal {"row":"density"}'));
    expect(errors).toEqual([]);
  });

  test('没有这个页签：打开失败，设置不动', async () => {
    const settings = setUp();
    const { page } = settings;
    await expect(page.open('bob.build/settings-tab')).rejects.toThrow(
      '没有设置页签 bob.build/settings-tab',
    );
    expect(page.getState().isOpen).toBe(false);
  });

  test('路径里有一步走不通：记日志，停在它前面，提示不交给中间那张；initialPath 抛错也只是不往右开', async () => {
    const settings = setUp();
    const { page, errors, journal } = settings;
    await page.open(GENERAL, {
      path: [level('一'), { kind: NOWHERE, target: {} }, level('二')],
      hints: { row: 'second' },
    });
    expect(shownCards(page)).toEqual([['list {}'], [levelCard('一')]]);
    expect(errors).toHaveLength(1);
    expect(journal).toContain('一 reveal null');
    expect(journal.filter((line) => line.includes('second'))).toEqual([]);

    settings.tabs.register({
      definition: settingsTab('bob.build/settings-tab', {
        initialPath: () => {
          throw new Error('算不出来');
        },
      }),
      order: 3,
    });
    await page.open('bob.build/settings-tab');
    expect(shownCards(page)).toEqual([['list {}']]);
    expect(errors).toHaveLength(2);
  });

  test('路径里的 target 不合接收组件的参数：跟走不通一样，一步都没走成时提示也不交给起始的卡', async () => {
    const settings = setUp();
    const { page, errors, journal } = settings;
    const path = [{ kind: LEVEL, target: { name: 1 } }];
    await page.open(GENERAL, { path, hints: { row: 'second' } });
    expect(shownCards(page)).toEqual([['list {}']]);
    expect(errors).toHaveLength(1);
    expect(journal.filter((line) => line.includes('second'))).toEqual([]);
  });
});

describe('设置页：页签撤掉，卡收掉', () => {
  test('页签撤掉：它开着的卡都销毁，正看着的回到第一个页签', async () => {
    const settings = setUp();
    const { page, journal } = settings;
    const unregister = settings.tabs.register({
      definition: settingsTab('bob.build/settings-tab'),
      order: 3,
    });
    await page.open('bob.build/settings-tab');
    await openFromColumn(settings, 0, level('一'));
    unregister();
    expect(page.getState()).toMatchObject({ isOpen: true, activeTabId: GENERAL });
    expect(shownCards(page)).toEqual([['list {}']]);
    await vi.waitFor(() => expect(journal).toContain('一 销毁'));
    expect(journal).toContain('列表 销毁');
  });

  test('卡还没建好就被收掉：建好的模型没人要，销毁', async () => {
    const settings = setUp();
    const { page, journal } = settings;
    await page.open(GENERAL);
    const list = await settingsModelAt(settings, 0);
    const opening = list.dispatch('open', level('一'));
    await vi.waitFor(() => expect(shownCards(page)).toHaveLength(2));
    page.closeLastCard();
    await opening;
    expect(shownCards(page)).toEqual([['list {}']]);
    await vi.waitFor(() => expect(journal).toContain('一 销毁'));
  });
});
