// agent对话树三处小细节（需求 0169）：卡窄时时间让给标题、没标题的叫「未命名对话」、退出搜索和已归档视图后焦点回到选中的那一行
import { startFakeAgentsHost, type FakeAgentsHost } from '@openatelier/testkit/node';
import { expect, test, type Locator } from '@playwright/test';
import { WITHOUT_SCROLLING } from '../canvas-shell/workbench-page.ts';
import {
  archivedEntryOf,
  conversationKeyOf,
  hoursAgo,
  makeFolder,
  projectKeyOf,
  putConversation,
  TreePage,
} from './tree-page.ts';

test.use({ locale: 'zh-CN' });

// 4 列宽的卡：树比 240 像素窄
const NARROW_RECT = { x: 0, y: 0, w: 148, h: 468 };
const WIDE_RECT = { x: 240, y: 0, w: 308, h: 468 };

let fakeHost: FakeAgentsHost;

test.beforeAll(async () => {
  fakeHost = await startFakeAgentsHost();
});

test.afterAll(async () => {
  await fakeHost?.stop();
});

/** 外观令牌 `name` 当字的颜色时算出来的颜色：在 `inside` 里放一个临时元素量。 */
function tokenColorIn(inside: Locator, name: string): Promise<string> {
  return inside.evaluate((element, token) => {
    const probe = document.createElement('span');
    probe.style.color = `var(${token})`;
    element.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  }, name);
}

function colorOf(locator: Locator): Promise<string> {
  return locator.evaluate((element) => getComputedStyle(element).color);
}

/** 一段字有没有被省略号截掉。 */
function isClipped(locator: Locator): Promise<boolean> {
  return locator.evaluate((element) => element.scrollWidth > element.clientWidth);
}

test('卡窄时行尾不写时间，短标题写得下；悬停只出「⋯」，已归档视图里也是；宽的卡照旧写时间、出「归档」', async ({
  page,
}) => {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const narrow = await workbench.openTree(NARROW_RECT);
  const wide = await workbench.openTree(WIDE_RECT);
  const project = await workbench.addProject(narrow, await makeFolder(fakeHost, 'narrow'));
  await workbench.addProject(wide, project.path);
  // 两个字：窄卡上行尾还写着时间时会被截成「修…」
  const agent = await putConversation(fakeHost, project, { title: '修复' });
  const archived = await putConversation(fakeHost, project, {
    title: '归档',
    archivedAt: hoursAgo(1),
  });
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

  await workbench.dispatchTab(narrow.tabId, 'openArchived', { scope: null });
  const archivedRow = workbench.row(narrow, conversationKeyOf(fakeHost.hostId, archived.id));
  await archivedRow.hover(WITHOUT_SCROLLING);
  await expect(archivedRow.locator('[data-time]')).toBeHidden();
  await expect(archivedRow.getByRole('button', { name: '更多' })).toBeVisible();
  await expect(archivedRow.getByRole('button', { name: '恢复' })).toBeHidden();
  await archivedRow.getByRole('button', { name: '更多' }).click(WITHOUT_SCROLLING);
  await expect(page.getByRole('menu').getByRole('menuitem')).toHaveText([
    /只读打开/,
    /恢复到原位置/,
  ]);
  await page.keyboard.press('Escape');
});

test('卡窄时在选择模式里悬停：时间也不冒出来挤标题', async ({ page }) => {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const narrow = await workbench.openTree(NARROW_RECT);
  const project = await workbench.addProject(narrow, await makeFolder(fakeHost, 'selecting'));
  const agent = await putConversation(fakeHost, project, { title: '修复' });
  const key = conversationKeyOf(fakeHost.hostId, agent.id);
  await workbench.dispatchTab(narrow.tabId, 'startSelection', { key });
  const row = workbench.row(narrow, key);
  await expect(row).toHaveAttribute('data-checked', 'true');
  await row.hover(WITHOUT_SCROLLING);
  await expect(row.locator('[data-time]')).toBeHidden();
});

test('没标题的对话叫「未命名对话」、灰字（跟有标题的不一样），列表和搜索结果里一样', async ({
  page,
}) => {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const tree = await workbench.openTree();
  const project = await workbench.addProject(tree, await makeFolder(fakeHost, 'untitled'));
  const agent = await putConversation(fakeHost, project, { title: null, minutesAgo: 1 });
  const titled = await putConversation(fakeHost, project, { title: '有标题的', minutesAgo: 2 });
  const row = workbench.row(tree, conversationKeyOf(fakeHost.hostId, agent.id));
  const title = row.getByText('未命名对话', { exact: true });
  await expect(title).toHaveAttribute('data-untitled', 'true');
  const muted = await tokenColorIn(tree.body, '--oa-fg-muted');
  const titledColor = await colorOf(
    workbench.row(tree, conversationKeyOf(fakeHost.hostId, titled.id)).getByText('有标题的'),
  );
  expect(await colorOf(title)).toBe(muted);
  expect(titledColor).not.toBe(muted);
  await workbench.dispatchTab(tree.tabId, 'openSearch', {});
  const hitTitle = tree.card.getByRole('option').getByText('未命名对话', { exact: true });
  await expect(hitTitle).toHaveAttribute('data-untitled', 'true');
  expect(await colorOf(hitTitle)).toBe(muted);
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

test('Esc 退出已归档视图：焦点回到进来的那一行（最底下的「已归档 N」或者那个项目）', async ({
  page,
}) => {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const tree = await workbench.openTree();
  const project = await workbench.addProject(tree, await makeFolder(fakeHost, 'archived-focus'));
  await putConversation(fakeHost, project, { title: '留着的' });
  await putConversation(fakeHost, project, { title: '归档的', archivedAt: hoursAgo(1) });
  const back = tree.card.getByRole('button', { name: '已归档 1 个' });
  const entry = archivedEntryOf(tree);
  await workbench.focusWithoutScrolling(tree.body);
  await workbench.dispatchTab(tree.tabId, 'openArchived', { scope: null });
  await expect(back).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(entry).toBeFocused();
  const projectRow = workbench.row(tree, projectKeyOf(project));
  await workbench.dispatchTab(tree.tabId, 'openArchived', { scope: projectKeyOf(project) });
  await expect(back).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(projectRow).toBeFocused();
});

test('选中的那一行不在列表上时，退出搜索焦点给正文', async ({ page }) => {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const tree = await workbench.openTree();
  await workbench.dispatchTab(tree.tabId, 'select', { key: 'conversation/gone/gone' });
  await workbench.focusWithoutScrolling(tree.body);
  await page.keyboard.press('Meta+F');
  await expect(tree.card.getByRole('searchbox')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(tree.card.getByRole('searchbox')).toHaveCount(0);
  await expect(tree.body).toBeFocused();
});
