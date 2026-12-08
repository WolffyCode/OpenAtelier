// agent对话树列表的小细节（需求 0131）：分区标题的选中和焦点、长标题的提示、「显示更多」对齐、顶上一行的悬停
import { startFakeAgentsHost, type FakeAgentsHost } from '@openatelier/testkit/node';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { WITHOUT_SCROLLING } from '../canvas-shell/workbench-page.ts';
import {
  conversationKeyOf,
  hoursAgo,
  makeFolder,
  projectKeyOf,
  putConversation,
  TreePage,
} from './tree-page.ts';

test.use({ locale: 'zh-CN' });

const LONG_TITLE =
  '把文件服务的监听改成每个目录一条独立的流，顺便看看高负载下为什么会漏掉刚写的文件';
const MORE_THAN_SHOWN = 6;
// 两个位置差一个像素以内算对齐（亚像素取整）
const ALIGN_TOLERANCE_PX = 1;
const TRANSPARENT = 'rgba(0, 0, 0, 0)';
const OPAQUE = /^rgb\(/;

let fakeHost: FakeAgentsHost;

test.beforeAll(async () => {
  fakeHost = await startFakeAgentsHost();
});

test.afterAll(async () => {
  await fakeHost?.stop();
});

async function openConnected(page: Page): Promise<TreePage> {
  const workbench = new TreePage(page);
  await workbench.open();
  await workbench.connect(fakeHost);
  return workbench;
}

function backgroundOf(locator: Locator): Promise<string> {
  return locator.evaluate((element) => getComputedStyle(element).backgroundColor);
}

/** 一段字的左边在哪（像素）。 */
function leftOfText(locator: Locator): Promise<number> {
  return locator.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    return range.getBoundingClientRect().left;
  });
}

test('键盘走到分区标题：跟对话行一样有选中的底色和蓝色焦点框，不是全局的绿框（需求 0131）', async ({
  page,
}) => {
  const workbench = await openConnected(page);
  const tree = await workbench.openTree();
  const project = await workbench.addProject(tree, await makeFolder(fakeHost, 'keys'));
  const agent = await putConversation(fakeHost, project, { title: '一个对话' });
  const key = conversationKeyOf(fakeHost.hostId, agent.id);
  const row = workbench.row(tree, key);
  await workbench.dispatchTab(tree.tabId, 'select', { key });
  await workbench.focusWithoutScrolling(row);
  // 用键盘走一下再回来：焦点框只在键盘走到时出（:focus-visible）
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowDown');
  await expect(row).toBeFocused();
  // 选中的底色是不透明的令牌色，过渡走完才是 rgb()
  await expect.poll(() => backgroundOf(row)).toMatch(OPAQUE);
  const selectedRowBackground = await backgroundOf(row);
  const rowRing = await row.evaluate((element) => getComputedStyle(element).boxShadow);
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  const header = workbench.row(tree, 'section/projects');
  await expect(header).toHaveAttribute('aria-selected', 'true');
  await expect(header).toBeFocused();
  // 底色有 0.12 秒的过渡，等它到位
  await expect.poll(() => backgroundOf(header)).toBe(selectedRowBackground);
  const headerStyle = await header.evaluate((element) => {
    const style = getComputedStyle(element);
    return { outline: style.outlineStyle, ring: style.boxShadow };
  });
  expect(headerStyle).toEqual({ outline: 'none', ring: rowRing });
});

test('标题被截掉时停上去看得到全文：列表、搜索结果、已归档视图里的对话都有提示（需求 0131）', async ({
  page,
}) => {
  const workbench = await openConnected(page);
  const tree = await workbench.openTree();
  const project = await workbench.addProject(tree, await makeFolder(fakeHost, 'titles'));
  await putConversation(fakeHost, project, { title: LONG_TITLE });
  await putConversation(fakeHost, project, {
    title: `归档的${LONG_TITLE}`,
    archivedAt: hoursAgo(1),
  });
  await expect(tree.body.getByTitle(LONG_TITLE, { exact: true })).toHaveText(LONG_TITLE);
  await workbench.dispatchTab(tree.tabId, 'openSearch', {});
  await workbench.dispatchTab(tree.tabId, 'setSearchQuery', { query: '监听' });
  await expect(tree.card.getByRole('option').getByTitle(LONG_TITLE, { exact: true })).toBeVisible();
  await workbench.dispatchTab(tree.tabId, 'closeSearch', {});
  await workbench.dispatchTab(tree.tabId, 'openArchived', { scope: null });
  await expect(tree.body.getByTitle(`归档的${LONG_TITLE}`, { exact: true })).toBeVisible();
});

test('「显示更多」「收起」的字跟上面对话的标题对齐（需求 0131）', async ({ page }) => {
  const workbench = await openConnected(page);
  const tree = await workbench.openTree();
  const project = await workbench.addProject(tree, await makeFolder(fakeHost, 'many'));
  for (let index = 0; index < MORE_THAN_SHOWN; index += 1) {
    await putConversation(fakeHost, project, { title: `对话 ${index}`, minutesAgo: index + 1 });
  }
  const more = tree.card.locator('[data-kind="showMore"]');
  await expect(more).toBeVisible();
  const titleLeft = await leftOfText(tree.body.getByTitle('对话 0', { exact: true }));
  expect(Math.abs((await leftOfText(more.locator('span'))) - titleLeft)).toBeLessThanOrEqual(
    ALIGN_TOLERANCE_PX,
  );
  await more.click(WITHOUT_SCROLLING);
  const less = tree.card.locator('[data-kind="showLess"]');
  await expect(less).toBeVisible();
  expect(Math.abs((await leftOfText(less.locator('span'))) - titleLeft)).toBeLessThanOrEqual(
    ALIGN_TOLERANCE_PX,
  );
  await expect(workbench.row(tree, projectKeyOf(project))).toBeVisible();
});

test('悬停顶上的「新对话」只亮这个按钮，整行和右边的搜索按钮不亮（需求 0131）', async ({
  page,
}) => {
  const workbench = await openConnected(page);
  const tree = await workbench.openTree();
  const newConversation = tree.card.getByRole('button', { name: '新对话', exact: true }).first();
  const search = tree.card.getByRole('button', { name: '搜索' });
  const topRow = newConversation.locator('xpath=..');
  await newConversation.hover(WITHOUT_SCROLLING);
  await expect.poll(() => backgroundOf(newConversation)).not.toBe(TRANSPARENT);
  expect(await backgroundOf(topRow)).toBe(TRANSPARENT);
  expect(await backgroundOf(search)).toBe(TRANSPARENT);
});
