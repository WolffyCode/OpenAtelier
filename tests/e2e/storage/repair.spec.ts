import { expect, test } from '@openatelier/testkit/e2e';
import type { Page } from '@playwright/test';
import { CARDS } from '../canvas-shell/workbench-page.ts';
import {
  canvasRecord,
  contentTab,
  counterState,
  listRecord,
  seedCard,
  noteState,
  snapshotOf,
  StoragePage,
  storedCanvas,
  storedTabState,
  type SeedTab,
  type SeedTabState,
} from './storage-page.ts';

test.use({ locale: 'zh-CN' });

// 两张画布的 id 按字母排 main 在 other 前面：meta 坏了以后，画布列表按 id 重建
const MAIN = 'canvas_seed_main';
const OTHER = 'canvas_seed_other';
const CANNOT_OPEN = '这个内容现在打不开';
// 谁也没声明的组件（需求 0255）
const NO_PROVIDER = '没有插件提供';
const RESET_NOTICE = '存下来的内容读不出来，另外留了一份，现在从头开始';
const UNREGISTERED = 'alice.test-cards/uninstalled';
const SEMVER = /^\d+\.\d+\.\d+/;
// 页面和测试进程读的是同一个系统时钟；ISO 时间只到毫秒，留一点余量
const CLOCK_SLACK_MS = 1000;
// 「打不开」的用例里拿来改布局的卡：改完冲刷一次，看打不开的那条内容有没有被写、被删
const MOVABLE_CARD = 'card_movable';
const MOVABLE_TAB = 'tab_movable';

/** 打开页面，把存储种成 `snapshot`，刷新后按它启动。 */
async function openSeeded(page: Page, snapshot: Parameters<StoragePage['seedAndReload']>[0]) {
  const storage = new StoragePage(page);
  await storage.open();
  await storage.seedAndReload(snapshot);
  return storage;
}

async function expectWarning(storage: StoragePage, text: string): Promise<void> {
  await expect.poll(() => storage.warnings()).toContainEqual(expect.stringContaining(text));
}

/** 只有 MAIN 一张画布，上面是 `target` 那张卡，加一张能拿来改布局的计数器。 */
function oneCardSnapshot(target: { readonly tab: SeedTab; readonly record: SeedTabState }) {
  return snapshotOf({
    list: listRecord([MAIN]),
    canvases: [
      canvasRecord({
        id: MAIN,
        name: '主页',
        cards: [
          seedCard({
            id: 'card_target',
            rect: { x: 0, y: 0, w: 308, h: 228 },
            tabs: [target.tab],
          }),
          seedCard({
            id: MOVABLE_CARD,
            rect: { x: 400, y: 0, w: 308, h: 228 },
            tabs: [contentTab(MOVABLE_TAB, CARDS.counter)],
          }),
        ],
      }),
    ],
    tabStates: [target.record],
  });
}

/** 页签显示占位（`notice`）和组件 id；改一次布局、冲刷以后，它的内容记录原样留着，也没进隔离表。 */
async function expectCannotOpenAndKept(
  storage: StoragePage,
  target: {
    readonly componentId: string;
    readonly status: string;
    readonly notice: string;
    readonly record: SeedTabState;
  },
): Promise<void> {
  const { tabId } = target.record;
  await expect.poll(async () => (await storage.tab(tabId))?.status).toBe(target.status);
  const notice = storage.card('card_target').getByRole('alert');
  await expect(notice).toContainText(target.notice);
  await expect(notice).toContainText(target.componentId);
  const movedRect = { x: 400, y: 320, w: 308, h: 228 };
  await storage.dispatchCanvas('moveCard', { cardId: MOVABLE_CARD, rect: movedRect });
  await storage.flush();
  const dump = await storage.dump();
  expect(storedCanvas(dump, MAIN)).toMatchObject({
    cards: [
      expect.objectContaining({ id: 'card_target' }),
      expect.objectContaining({ id: MOVABLE_CARD, rect: movedRect }),
    ],
  });
  expect(storedTabState(dump, tabId)).toEqual(target.record);
  expect(dump.quarantine.filter((record) => record.key === tabId)).toEqual([]);
}

test.describe('坏数据：卡片和页签', () => {
  test('卡片的位置读不出来：换到眼前的空位，内容还在；跟别的卡叠着的照原样留着；日志和控制台各记一条', async ({
    page,
  }) => {
    const stacked = { x: 160, y: 80, w: 308, h: 228 };
    const canvas = canvasRecord({
      id: MAIN,
      name: '主页',
      cards: [
        seedCard({
          id: 'card_kept',
          rect: { x: 0, y: 0, w: 308, h: 228 },
          tabs: [contentTab('tab_kept', CARDS.counter)],
        }),
        seedCard({
          id: 'card_stacked',
          rect: stacked,
          z: 1,
          tabs: [contentTab('tab_stacked', CARDS.counter)],
        }),
        seedCard({
          id: 'card_lost',
          rect: { x: 480, y: 120, w: -308, h: 228 },
          tabs: [contentTab('tab_lost', CARDS.note)],
        }),
      ],
    });
    const storage = await openSeeded(
      page,
      snapshotOf({
        list: listRecord([MAIN]),
        canvases: [canvas],
        tabStates: [
          noteState({ tabId: 'tab_lost', canvasId: MAIN }, '挪了位置的便签'),
          counterState({ tabId: 'tab_stacked', canvasId: MAIN }, 4),
        ],
      }),
    );
    expect(await storage.rectOf('card_kept')).toEqual({ x: 0, y: 0, w: 308, h: 228 });
    expect(await storage.rectOf('card_stacked')).toEqual(stacked);
    const area = await storage.areaBox();
    const lost = await storage.rectOf('card_lost');
    expect(lost.w).toBeGreaterThan(0);
    expect(lost.x + lost.w).toBeLessThanOrEqual(area.width);
    expect(lost.y + lost.h).toBeLessThanOrEqual(area.height);
    await expectWarning(storage, '卡片 card_lost 的位置读不出来，换到了空位');
    await expect
      .poll(() => storage.consoleWarnings)
      .toContainEqual(expect.stringContaining('卡片 card_lost 的位置读不出来'));
    await expect(storage.noteBox('card_lost')).toHaveValue('挪了位置的便签');
    await expect.poll(() => storage.tabState('tab_stacked')).toEqual({ count: 4 });
    const dump = await storage.dump();
    expect(dump.quarantine).toContainEqual(
      expect.objectContaining({ collection: 'canvases', key: MAIN, raw: canvas }),
    );
    expect(storedCanvas(dump, MAIN)).toMatchObject({ cards: (await storage.canvas()).cards });
  });

  test('某张卡没有页签：去掉这张卡；当前页签不在页签列表里：改成第一个', async ({ page }) => {
    const storage = await openSeeded(
      page,
      snapshotOf({
        list: listRecord([MAIN]),
        canvases: [
          canvasRecord({
            id: MAIN,
            name: '主页',
            cards: [
              seedCard({
                id: 'card_empty',
                rect: { x: 0, y: 0, w: 308, h: 228 },
                tabs: [],
                activeTabId: 'tab_nowhere',
              }),
              seedCard({
                id: 'card_lost_active',
                rect: { x: 400, y: 0, w: 388, h: 228 },
                tabs: [
                  contentTab('tab_first', CARDS.counter),
                  contentTab('tab_second', CARDS.note),
                ],
                activeTabId: 'tab_missing',
              }),
            ],
          }),
        ],
        tabStates: [counterState({ tabId: 'tab_first', canvasId: MAIN }, 9)],
      }),
    );
    expect((await storage.canvas()).cards.map((card) => card.id)).toEqual(['card_lost_active']);
    await expect(storage.card('card_empty')).toHaveCount(0);
    expect((await storage.cardState('card_lost_active')).activeTabId).toBe('tab_first');
    await expect(storage.tabButton('tab_first')).toHaveAttribute('aria-selected', 'true');
    await expect(storage.counterDisplay('card_lost_active')).toHaveText('9');
    await expectWarning(storage, '第 0 张卡没有页签，去掉了');
    await expectWarning(storage, '卡片 card_lost_active 的当前页签不在页签列表里，改成了第一个');
    expect((await storage.dump()).quarantine).toContainEqual(
      expect.objectContaining({ collection: 'canvases', key: MAIN }),
    );
  });

  test('页签 id 重复（同一张画布里、不同画布之间）：后出现的换新 id，内容跟着拷过去', async ({
    page,
  }) => {
    const duplicated = 'tab_duplicated';
    const noteTab = contentTab(duplicated, CARDS.note);
    const storage = await openSeeded(
      page,
      snapshotOf({
        list: listRecord([MAIN, OTHER]),
        canvases: [
          canvasRecord({
            id: MAIN,
            name: '甲',
            cards: [
              seedCard({
                id: 'card_main_first',
                rect: { x: 0, y: 0, w: 308, h: 228 },
                tabs: [noteTab],
              }),
              seedCard({
                id: 'card_main_second',
                rect: { x: 400, y: 0, w: 308, h: 228 },
                tabs: [noteTab],
              }),
            ],
          }),
          canvasRecord({
            id: OTHER,
            name: '乙',
            cards: [
              seedCard({
                id: 'card_other',
                rect: { x: 0, y: 0, w: 308, h: 228 },
                tabs: [noteTab],
              }),
            ],
          }),
        ],
        tabStates: [noteState({ tabId: duplicated, canvasId: MAIN }, '重复页签的内容')],
      }),
    );
    const sameCanvasCopy = await storage.cardState('card_main_second');
    const sameCanvasTabId = sameCanvasCopy.activeTabId;
    expect(await storage.tabIdsOf('card_main_first')).toEqual([duplicated]);
    expect(sameCanvasCopy.tabs.map((tab) => tab.id)).toEqual([sameCanvasTabId]);
    expect(sameCanvasTabId).not.toBe(duplicated);
    await storage.switchCanvasTo('乙');
    await expect.poll(async () => (await storage.canvas(OTHER)).cards.length).toBe(1);
    const otherCanvasTabId = (await storage.cardState('card_other')).activeTabId;
    expect([duplicated, sameCanvasTabId]).not.toContain(otherCanvasTabId);

    const copied = { draft: '重复页签的内容', saved: '重复页签的内容' };
    await expect(storage.noteBox('card_other')).toHaveValue(copied.draft);
    const dump = await storage.dump();
    expect(storedTabState(dump, duplicated)).toMatchObject({ canvasId: MAIN, state: copied });
    expect(storedTabState(dump, sameCanvasTabId)).toMatchObject({ canvasId: MAIN, state: copied });
    expect(storedTabState(dump, otherCanvasTabId)).toMatchObject({
      canvasId: OTHER,
      state: copied,
    });
    await expectWarning(storage, `页签 id ${duplicated} 重复了，后一个换成了 ${sameCanvasTabId}`);
    await expectWarning(storage, `页签 id ${duplicated} 重复了，后一个换成了 ${otherCanvasTabId}`);
    for (const canvasId of [MAIN, OTHER]) {
      expect(dump.quarantine).toContainEqual(
        expect.objectContaining({ collection: 'canvases', key: canvasId, reason: '页签 id 重复' }),
      );
    }
  });

  test('页签的内容认不出来（结构不对、记录跟组件对不上）：原数据进隔离表，页签回到初始状态，页签上有小提示', async ({
    page,
  }) => {
    const garbled: SeedTabState = {
      tabId: 'tab_garbled',
      canvasId: MAIN,
      component: CARDS.note,
      version: 1,
      state: { draft: 42 },
    };
    // 计数器的页签，存的却是便签的记录
    const mismatched = noteState({ tabId: 'tab_mismatched', canvasId: MAIN }, '组件对不上');
    const storage = await openSeeded(
      page,
      snapshotOf({
        list: listRecord([MAIN]),
        canvases: [
          canvasRecord({
            id: MAIN,
            name: '主页',
            cards: [
              seedCard({
                id: 'card_single',
                rect: { x: 0, y: 0, w: 308, h: 228 },
                tabs: [contentTab(garbled.tabId, CARDS.note)],
              }),
              seedCard({
                id: 'card_pair',
                rect: { x: 400, y: 0, w: 388, h: 228 },
                tabs: [
                  contentTab(mismatched.tabId, CARDS.counter),
                  contentTab('tab_fine', CARDS.counter),
                ],
              }),
            ],
          }),
        ],
        tabStates: [garbled, mismatched, counterState({ tabId: 'tab_fine', canvasId: MAIN }, 6)],
      }),
    );
    await expect
      .poll(() => storage.tab(garbled.tabId))
      .toMatchObject({ status: 'ready', state: { draft: '', saved: '' }, notice: 'reset' });
    await expect
      .poll(() => storage.tab(mismatched.tabId))
      .toMatchObject({ status: 'ready', state: { count: 0 }, notice: 'reset' });
    await expect.poll(() => storage.tabState('tab_fine')).toEqual({ count: 6 });
    expect((await storage.tab('tab_fine'))?.notice).toBeUndefined();
    // 只有一个页签的卡，小提示在标题栏上；两个页签的卡，在那个页签上
    const singleNotice = storage.header('card_single').locator('[data-notice="reset"]');
    await expect(singleNotice).toBeVisible();
    await expect(singleNotice).toHaveAttribute('aria-label', RESET_NOTICE);
    await expect(
      storage.tabButton(mismatched.tabId).locator('[data-notice="reset"]'),
    ).toBeVisible();
    await expect(storage.tabButton('tab_fine').locator('[data-notice]')).toHaveCount(0);

    await expect
      .poll(async () => (await storage.dump()).tabStates.map((entry) => entry.key))
      .toEqual(['tab_fine']);
    const { quarantine } = await storage.dump();
    for (const record of [garbled, mismatched]) {
      expect(quarantine).toContainEqual(
        expect.objectContaining({ collection: 'tabStates', key: record.tabId, raw: record }),
      );
      await expectWarning(storage, `页签 ${record.tabId} 的内容读不出来，回到初始状态`);
    }
  });

  test('把页签的组件 id 改成没登记的：页签留着，显示「没有插件提供」和组件 id，内容不写不删；改回来后内容还在', async ({
    page,
  }) => {
    const record = noteState({ tabId: 'tab_lost', canvasId: MAIN }, '还在的内容');
    const storage = await openSeeded(
      page,
      oneCardSnapshot({ tab: contentTab(record.tabId, UNREGISTERED), record }),
    );
    expect(await storage.componentsOf('card_target')).toEqual([UNREGISTERED]);
    await expectCannotOpenAndKept(storage, {
      componentId: UNREGISTERED,
      status: 'missing-component',
      notice: NO_PROVIDER,
      record,
    });

    await storage.seedAndReload(
      oneCardSnapshot({ tab: contentTab(record.tabId, CARDS.note), record }),
    );
    await expect(storage.noteBox('card_target')).toHaveValue('还在的内容');
    expect(await storage.tabState(record.tabId)).toEqual({
      draft: '还在的内容',
      saved: '还在的内容',
    });
  });

  test('页签内容的版本比组件声明的高：显示「打不开」，数据不变', async ({ page }) => {
    const record: SeedTabState = {
      tabId: 'tab_newer',
      canvasId: MAIN,
      component: CARDS.note,
      version: 2,
      state: { draft: '新版本写的', saved: '新版本写的', color: 'yellow' },
    };
    const storage = await openSeeded(
      page,
      oneCardSnapshot({ tab: contentTab(record.tabId, CARDS.note), record }),
    );
    await expectCannotOpenAndKept(storage, {
      componentId: CARDS.note,
      status: 'newer-content',
      notice: CANNOT_OPEN,
      record,
    });
  });
});

test.describe('坏数据：整条记录', () => {
  test('整条画布记录读不出来：原样进隔离表，这张画布显示为空白并提示，它的页签内容不删', async ({
    page,
  }) => {
    const broken = {
      id: OTHER,
      name: '坏掉的画布',
      icon: 'code',
      camera: { x: 0, y: 0, zoom: -1 },
      cards: '不是数组',
    };
    const brokenTabState = noteState({ tabId: 'tab_on_broken', canvasId: OTHER }, '留着的内容');
    const storage = await openSeeded(
      page,
      snapshotOf({
        list: listRecord([MAIN, OTHER], OTHER),
        canvases: [
          canvasRecord({
            id: MAIN,
            name: '正常的画布',
            cards: [
              seedCard({
                id: 'card_fine',
                rect: { x: 0, y: 0, w: 308, h: 228 },
                tabs: [contentTab('tab_fine', CARDS.counter)],
              }),
            ],
          }),
          broken,
        ],
        tabStates: [counterState({ tabId: 'tab_fine', canvasId: MAIN }, 1), brokenTabState],
      }),
    );
    const list = await storage.canvasList();
    expect(list.canvases.map((canvas) => canvas.name)).toEqual(['正常的画布', '坏掉的画布']);
    expect(list.activeCanvasId).toBe(OTHER);
    expect((await storage.canvas()).cards).toEqual([]);
    const hint = page.getByRole('alert').filter({ hasText: '这张画布的数据读不出来' });
    await expect(hint).toHaveText('这张画布的数据读不出来，原数据另外留了一份，现在显示为空白');
    const dump = await storage.dump();
    expect(dump.quarantine).toContainEqual(
      expect.objectContaining({
        collection: 'canvases',
        key: OTHER,
        raw: broken,
        reason: '画布记录读不出来',
      }),
    );
    expect(storedTabState(dump, brokenTabState.tabId)).toEqual(brokenTabState);
    await expectWarning(storage, `画布 ${OTHER} 的记录读不出来，进了隔离表，先显示为空白`);

    await storage.switchCanvasTo('正常的画布');
    await expect(storage.counterDisplay('card_fine')).toHaveText('1');
    await expect(hint).toHaveCount(0);

    // 坏记录原样留在存储里：再启动还认得出它读不出来、还提示，它的页签内容还在
    await storage.reloadAsEditor();
    await storage.switchCanvasTo('坏掉的画布');
    await expect(hint).toBeVisible();
    const restarted = await storage.dump();
    expect(storedCanvas(restarted, OTHER)).toEqual(broken);
    expect(storedTabState(restarted, brokenTabState.tabId)).toEqual(brokenTabState);
  });

  test('画布列表的记录读不出来：原样进隔离表，从画布记录重建（名字、图标都在），当前画布取第一张', async ({
    page,
  }) => {
    const brokenList = { canvasOrder: '乱掉了', activeCanvasId: 42 };
    const storage = await openSeeded(
      page,
      snapshotOf({
        list: brokenList,
        canvases: [
          canvasRecord({ id: OTHER, name: '乙', icon: 'code', cards: [] }),
          canvasRecord({ id: MAIN, name: '甲', icon: 'house', cards: [] }),
        ],
      }),
    );
    expect(await storage.canvasList()).toEqual({
      canvases: [
        { id: MAIN, name: '甲', icon: 'house' },
        { id: OTHER, name: '乙', icon: 'code' },
      ],
      activeCanvasId: MAIN,
    });
    await storage.openCanvasList();
    await expect(storage.canvasRow('甲')).toBeVisible();
    await expect(storage.canvasRow('乙')).toBeVisible();
    const dump = await storage.dump();
    expect(dump.list).toEqual({ activeCanvasId: MAIN, canvasOrder: [MAIN, OTHER] });
    expect(dump.meta).toMatchObject({ editorEpoch: 1 });
    expect(dump.quarantine).toContainEqual(
      expect.objectContaining({
        collection: 'list',
        key: 'main',
        raw: brokenList,
        reason: '画布列表的记录读不出来',
      }),
    );
    await expectWarning(storage, '画布列表的记录读不出来，进了隔离表，按画布记录重建');
  });

  test('隔离表只进不出：每一条都留着原始数据、原因、时间和当时的程序版本，再启动也还在', async ({
    page,
  }) => {
    const startedAt = Date.now();
    const brokenList = { canvasOrder: 7, editorEpoch: 0 };
    const broken = { id: OTHER, name: '坏掉的画布', cards: null };
    const garbled: SeedTabState = {
      tabId: 'tab_garbled',
      canvasId: MAIN,
      component: CARDS.counter,
      version: 1,
      state: 'not-a-count',
    };
    const storage = await openSeeded(
      page,
      snapshotOf({
        list: brokenList,
        canvases: [
          canvasRecord({
            id: MAIN,
            name: '主页',
            cards: [
              seedCard({
                id: 'card_garbled',
                rect: { x: 0, y: 0, w: 308, h: 228 },
                tabs: [contentTab(garbled.tabId, CARDS.counter)],
              }),
            ],
          }),
          broken,
        ],
        tabStates: [garbled],
      }),
    );
    const expected = [
      { partition: 'canvas', collection: 'list', key: 'main', raw: brokenList },
      { partition: 'canvas', collection: 'canvases', key: OTHER, raw: broken },
      { partition: 'canvas', collection: 'tabStates', key: garbled.tabId, raw: garbled },
    ];
    const recordShape = {
      reason: expect.stringMatching(/\S/),
      at: expect.any(String),
      appVersion: expect.stringMatching(SEMVER),
    };
    await expect
      .poll(async () => (await storage.dump()).quarantine)
      .toEqual(expect.arrayContaining(expected.map((each) => ({ ...each, ...recordShape }))));
    const first = (await storage.dump()).quarantine;
    const finishedAt = Date.now();
    for (const record of first) {
      expect(Object.keys(record).toSorted()).toEqual(
        ['appVersion', 'at', 'collection', 'key', 'partition', 'raw', 'reason'].toSorted(),
      );
      const at = Date.parse(record.at);
      expect(at).toBeGreaterThanOrEqual(startedAt - CLOCK_SLACK_MS);
      expect(at).toBeLessThanOrEqual(finishedAt + CLOCK_SLACK_MS);
    }

    await storage.reloadAsEditor();
    await storage.settle();
    const second = (await storage.dump()).quarantine;
    expect(second.length).toBeGreaterThanOrEqual(first.length);
    expect(second).toEqual(expect.arrayContaining(first));
  });

  test('启动清扫：存储里没有对应页签的内容（异常退出留下的），在拿到编辑权、数据都校验通过时清掉，清之前先进隔离表', async ({
    page,
  }) => {
    const orphan = counterState({ tabId: 'tab_orphan', canvasId: MAIN }, 7);
    const storage = await openSeeded(
      page,
      snapshotOf({
        list: listRecord([MAIN]),
        canvases: [
          canvasRecord({
            id: MAIN,
            name: '主页',
            cards: [
              seedCard({
                id: 'card_live',
                rect: { x: 0, y: 0, w: 308, h: 228 },
                tabs: [contentTab('tab_live', CARDS.counter)],
              }),
            ],
          }),
        ],
        tabStates: [counterState({ tabId: 'tab_live', canvasId: MAIN }, 1), orphan],
      }),
    );
    await expect
      .poll(async () => (await storage.dump()).tabStates.map((entry) => entry.key))
      .toEqual(['tab_live']);
    expect((await storage.dump()).quarantine).toEqual([
      expect.objectContaining({
        collection: 'tabStates',
        key: orphan.tabId,
        raw: orphan,
        reason: '启动清扫：没有对应的页签',
      }),
    ]);
    await expectWarning(storage, '启动清扫：1 条没有对应页签的内容进了隔离表');
    await expect(storage.counterDisplay('card_live')).toHaveText('1');
  });
});
