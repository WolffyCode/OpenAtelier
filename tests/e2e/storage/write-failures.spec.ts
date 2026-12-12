import { expect, test } from '@openatelier/testkit/e2e';
import type { Page } from '@playwright/test';
import { CARDS } from '../canvas-shell/workbench-page.ts';
import { EDITING, StoragePage, storedCanvas, storedTabState } from './storage-page.ts';

test.use({ locale: 'zh-CN' });

// 一直失败：用例里不会用完
const ALWAYS = 1000;
const RETRY_ERROR = '改动没能写进存储，稍后重试';
const SAVE_FAILED = '改动没能保存，请刷新页面';
const MIDDLE_RECT = { x: 320, y: 0, w: 308, h: 228 };
const RIGHT_RECT = { x: 640, y: 0, w: 308, h: 228 };
// 失败三次才提示，第四次重试要等 0.25 + 1 + 4 秒左右，机器忙时再慢一些
const RECOVERY_TIMEOUT_MS = 15_000;
// 提示条平时离窗口顶 8，浮岛停在上边时在这一条里
const BANNER_TOP_BAND = 56;

/** 打开页面、摆一张计数器，等存储静下来。 */
async function openWithCounter(page: Page) {
  const storage = new StoragePage(page);
  await storage.open();
  const counter = await storage.placeCard(CARDS.counter, { x: 0, y: 0, w: 308, h: 228 });
  await storage.settle();
  return { storage, counter };
}

async function retryErrorCount(storage: StoragePage): Promise<number> {
  return (await storage.errors()).filter((message) => message.includes(RETRY_ERROR)).length;
}

test.describe('写失败', () => {
  test('写失败两次：自动退避重试，第三次写进去，顶上不提示', async ({ page }) => {
    const { storage, counter } = await openWithCounter(page);
    await storage.failWrites('failed', 2);
    await storage.dispatchTab(counter.tabId, 'increment', {});
    await expect
      .poll(async () => storedTabState(await storage.dump(), counter.tabId), {
        timeout: RECOVERY_TIMEOUT_MS,
      })
      .toMatchObject({ state: { count: 1 } });
    expect(await retryErrorCount(storage)).toBe(2);
    expect(await storage.status()).toEqual(EDITING);
    await expect(storage.banner).toHaveCount(0);
  });

  test('连续失败三次：顶上提示「改动没能保存」并引导刷新；之后写进去了，提示自己消失', async ({
    page,
  }) => {
    const { storage, counter } = await openWithCounter(page);
    await storage.failWrites('failed', 3);
    await storage.dispatchTab(counter.tabId, 'increment', {});
    await storage.expectStatus({ mode: 'editing', problem: 'failed' });
    await expect(storage.banner).toContainText(SAVE_FAILED);
    await expect(storage.banner.getByRole('button', { name: '刷新', exact: true })).toBeVisible();
    expect(await storage.stash()).not.toBeNull();

    await expect.poll(() => storage.status(), { timeout: RECOVERY_TIMEOUT_MS }).toEqual(EDITING);
    await expect(storage.banner).toHaveCount(0);
    expect(storedTabState(await storage.dump(), counter.tabId)).toMatchObject({
      state: { count: 1 },
    });
    expect(await storage.stash()).toBeNull();
  });

  const IMMEDIATE_PROBLEMS = [
    {
      title: '存储空间满了（QuotaExceededError）：单独提示「存储空间不够」',
      kind: 'quota',
      problem: 'quota',
      text: '存储空间不够，改动没能保存；腾出空间后刷新页面',
    },
    {
      title: '跟存储的连接丢了：不等连续失败，提示「改动没能保存」并引导刷新',
      kind: 'connection-lost',
      problem: 'failed',
      text: SAVE_FAILED,
    },
  ] as const;

  for (const scenario of IMMEDIATE_PROBLEMS) {
    test(scenario.title, async ({ page }) => {
      const { storage, counter } = await openWithCounter(page);
      await storage.failWrites(scenario.kind, ALWAYS);
      await storage.dispatchTab(counter.tabId, 'increment', {});
      await storage.expectStatus({ mode: 'editing', problem: scenario.problem });
      await expect(storage.banner).toHaveAttribute('data-warning', 'true');
      await expect(storage.banner).toContainText(scenario.text);
      await expect(storage.banner.getByRole('button', { name: '刷新', exact: true })).toBeVisible();
      expect(await storage.stash()).not.toBeNull();
    });
  }

  test('一直写不进去：存储里还是改之前的样子，没有半截的布局；刷新后先把 sessionStorage 里暂存的改动补回去', async ({
    page,
  }) => {
    const storage = new StoragePage(page);
    await storage.open();
    const { activeCanvasId } = await storage.canvasList();
    const canvasId = activeCanvasId ?? '';
    const left = await storage.placeCard(CARDS.counter, { x: 0, y: 0, w: 308, h: 228 });
    const middle = await storage.placeCard(CARDS.note, MIDDLE_RECT);
    const right = await storage.placeCard(CARDS.counter, RIGHT_RECT);
    await storage.settle();
    const before = await storage.dump();

    await storage.failWrites('failed', ALWAYS);
    // 挪三张卡的位置，再改计数器的内容
    await storage.dispatchCanvas('moveCard', {
      cardId: left.cardId,
      rect: { x: 0, y: 0, w: 468, h: 228 },
    });
    for (const card of [middle, right]) {
      const rect = await storage.rectOf(card.cardId);
      await storage.dispatchCanvas('moveCard', {
        cardId: card.cardId,
        rect: { ...rect, y: rect.y + 240 },
      });
    }
    await storage.dispatchTab(left.tabId, 'increment', {});
    await storage.dispatchTab(left.tabId, 'increment', {});
    await storage.expectStatus({ mode: 'editing', problem: 'failed' });
    expect(await storage.rectOf(middle.cardId)).not.toEqual(MIDDLE_RECT);
    expect(await storage.rectOf(right.cardId)).not.toEqual(RIGHT_RECT);
    const cardsAfter = (await storage.canvas()).cards;
    const during = await storage.dump();
    expect(during.meta).toEqual(before.meta);
    expect(during.list).toEqual(before.list);
    expect(during.canvases).toEqual(before.canvases);
    expect(during.tabStates).toEqual(before.tabStates);
    expect(await storage.stash()).not.toBeNull();

    await storage.reloadAsEditor();
    expect((await storage.canvas()).cards).toEqual(cardsAfter);
    await expect.poll(() => storage.tabState(left.tabId)).toEqual({ count: 2 });
    const restored = await storage.dump();
    expect(storedCanvas(restored, canvasId)).toMatchObject({ cards: cardsAfter });
    expect(storedTabState(restored, left.tabId)).toMatchObject({ state: { count: 2 } });
    expect(await storage.stash()).toBeNull();
  });
});

test.describe('提示条让开浮岛（需求 0197）', () => {
  test('浮岛停在上边正中：「改动没能保存」挪到浮岛下面，浮岛不压住它', async ({ page }) => {
    // 壳子的本机偏好记在内核名下（需求 0264）：openatelier.prefs/<主人>/<项>
    await page.addInitScript(() => {
      localStorage.setItem(
        'openatelier.prefs/openatelier.shell/island-placement',
        JSON.stringify({ edge: 'top', ratio: 0.5 }),
      );
    });
    const { storage, counter } = await openWithCounter(page);
    await storage.failWrites('failed', ALWAYS);
    await storage.dispatchTab(counter.tabId, 'increment', {});
    await expect(storage.banner).toContainText(SAVE_FAILED);
    const island = await storage.boxOf(storage.island);
    expect(island.y).toBeLessThan(BANNER_TOP_BAND);
    await expect
      .poll(async () => (await storage.boxOf(storage.banner)).y)
      .toBeGreaterThanOrEqual(island.y + island.height);
  });
});
