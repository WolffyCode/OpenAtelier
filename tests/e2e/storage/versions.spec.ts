import { expect, test } from '@playwright/test';
import { CARDS, WITHOUT_SCROLLING } from '../canvas-shell/workbench-page.ts';
import { StoragePage } from './storage-page.ts';

test.use({ locale: 'zh-CN' });

const READ_ONLY_ERROR = /只读/;

test.describe('版本', () => {
  test('别的页面升级了数据库：这边关掉连接、转成只读，提示刷新；刷新后数据「来自更新的版本」，只能看，什么都不写', async ({
    page,
  }) => {
    const storage = new StoragePage(page);
    await storage.open();
    const counter = await storage.placeCard(CARDS.counter, { col: 0, row: 0, w: 8, h: 6 });
    await storage.dispatchTab(counter.tabId, 'increment', {});
    await storage.dispatchTab(counter.tabId, 'increment', {});
    await storage.settle();
    const before = await storage.dump();

    await storage.bumpVersion();
    await storage.expectStatus({ mode: 'read-only', reason: 'upgraded-elsewhere' });
    await expect(storage.banner).toContainText('另一个页面升级了数据，请刷新');
    const reloadButton = storage.banner.getByRole('button', { name: '刷新', exact: true });
    await expect(reloadButton).toBeVisible();
    await expect(storage.card(counter.cardId).getByRole('button', { name: '加一' })).toBeDisabled();
    await expect(storage.dispatchTab(counter.tabId, 'increment', {})).rejects.toThrow(
      READ_ONLY_ERROR,
    );

    const reloaded = page.waitForEvent('load');
    await reloadButton.click(WITHOUT_SCROLLING);
    await reloaded;
    await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
    await storage.expectStatus({ mode: 'read-only', reason: 'newer-data' });
    await expect(storage.banner).toContainText('数据来自更新的版本，这里只能看，改动不会保存');
    await expect(storage.counterDisplay(counter.cardId)).toHaveText('2');
    await expect(storage.card(counter.cardId).getByRole('button', { name: '加一' })).toBeDisabled();
    await expect(storage.dispatchTab(counter.tabId, 'increment', {})).rejects.toThrow(
      READ_ONLY_ERROR,
    );
    // 改布局的画布命令也被拒掉；滚动照常
    await expect(
      storage.dispatchCanvas('moveCard', {
        cardId: counter.cardId,
        rect: { col: 12, row: 4, w: 8, h: 6 },
      }),
    ).rejects.toThrow(READ_ONLY_ERROR);
    await storage.dispatchCanvas('scrollTo', { col: 3 });
    await expect.poll(async () => (await storage.canvas()).scrollCol).toBe(3);
    await storage.flush();
    expect(await storage.dump()).toEqual(before);
  });
});
