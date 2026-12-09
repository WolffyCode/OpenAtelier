// agent对话树三处小细节（需求 0169）：卡窄时时间让给标题、没标题的叫「未命名对话」、退出搜索后焦点回到选中的那一行
import { startFakeAgentsHost, type FakeAgentsHost } from '@openatelier/testkit/node';
import { expect, test, type Locator } from '@playwright/test';
import { WITHOUT_SCROLLING } from '../canvas-shell/workbench-page.ts';
import { conversationKeyOf, makeFolder, putConversation, TreePage } from './tree-page.ts';

test.use({ locale: 'zh-CN' });

// 4 列宽的卡：树比 240 像素窄
const NARROW_RECT = { col: 0, row: 0, w: 4, h: 12 };
const WIDE_RECT = { col: 6, row: 0, w: 8, h: 12 };

let fakeHost: FakeAgentsHost;

test.beforeAll(async () => {
  fakeHost = await startFakeAgentsHost();
});

test.afterAll(async () => {
  await fakeHost?.stop();
});

/** 一段字有没有被省略号截掉。 */
function isClipped(locator: Locator): Promise<boolean> {
  return locator.evaluate((element) => element.scrollWidth > element.clientWidth);
}

test('卡窄时行尾不写时间，短标题写得下；悬停只出「⋯」；宽的卡照旧写时间、出「归档」', async ({
  page,
}) => {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const narrow = await workbench.openTree(NARROW_RECT);
  const wide = await workbench.openTree(WIDE_RECT);
  const project = await workbench.addProject(narrow, await makeFolder(fakeHost, 'narrow'));
  await workbench.addProject(wide, project.path);
  // 两个字：窄卡上行尾还写着时间时会被截成「修…」
  const agent = await putConversation(fakeHost, project, { title: '修复' });
  const key = conversationKeyOf(fakeHost.hostId, agent.id);
  const narrowRow = workbench.row(narrow, key);
  const wideRow = workbench.row(wide, key);
  await expect(narrowRow).toBeVisible();
  await expect(narrowRow.locator('[data-time]')).toBeHidden();
  await expect(wideRow.locator('[data-time]')).toBeVisible();
  expect(await isClipped(narrowRow.getByText('修复', { exact: true }))).toBe(false);
  await narrowRow.hover(WITHOUT_SCROLLING);
  await expect(narrowRow.getByRole('button', { name: '更多' })).toBeVisible();
  await expect(narrowRow.getByRole('button', { name: '归档' })).toBeHidden();
  await wideRow.hover(WITHOUT_SCROLLING);
  await expect(wideRow.getByRole('button', { name: '归档' })).toBeVisible();
});

test('没标题的对话叫「未命名对话」、灰字，列表和搜索结果里一样', async ({ page }) => {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const tree = await workbench.openTree();
  const project = await workbench.addProject(tree, await makeFolder(fakeHost, 'untitled'));
  const agent = await putConversation(fakeHost, project, { title: null });
  const row = workbench.row(tree, conversationKeyOf(fakeHost.hostId, agent.id));
  const title = row.getByText('未命名对话', { exact: true });
  await expect(title).toHaveAttribute('data-untitled', 'true');
  const color = await title.evaluate((element) => getComputedStyle(element).color);
  await workbench.dispatchTab(tree.tabId, 'openSearch', {});
  const hitTitle = tree.card.getByRole('option').getByText('未命名对话', { exact: true });
  await expect(hitTitle).toHaveAttribute('data-untitled', 'true');
  expect(await hitTitle.evaluate((element) => getComputedStyle(element).color)).toBe(color);
});

test('⌘F 再 Esc 退出搜索：焦点回到选中的那一行，↓ 接着走', async ({ page }) => {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const tree = await workbench.openTree();
  const project = await workbench.addProject(tree, await makeFolder(fakeHost, 'focus'));
  const first = await putConversation(fakeHost, project, { title: '先', minutesAgo: 1 });
  const second = await putConversation(fakeHost, project, { title: '后', minutesAgo: 2 });
  const firstKey = conversationKeyOf(fakeHost.hostId, first.id);
  const firstRow = workbench.row(tree, firstKey);
  await workbench.dispatchTab(tree.tabId, 'select', { key: firstKey });
  await workbench.focusWithoutScrolling(firstRow);
  await page.keyboard.press('Meta+F');
  await expect(tree.card.getByRole('searchbox')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(tree.card.getByRole('searchbox')).toHaveCount(0);
  await expect(firstRow).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(workbench.row(tree, conversationKeyOf(fakeHost.hostId, second.id))).toBeFocused();
});
