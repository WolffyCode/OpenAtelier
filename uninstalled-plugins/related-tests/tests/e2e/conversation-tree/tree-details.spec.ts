// agent对话树列表的小细节（需求 0131，0168 照 Codex 改过）：分区标题的选中、焦点和悬停，长标题的提示，「显示更多」「加载更多」对齐，顶上一行的悬停
import { basename } from 'node:path';
import { startFakeAgentsHost, type FakeAgentsHost } from '@openatelier/testkit/node';
import { expect, test, type Locator } from '@playwright/test';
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
// 已归档视图一次列 12 个，多一个才有「加载更多」
const MORE_THAN_A_PAGE = 13;
// 两个位置差一个像素以内算对齐（亚像素取整）
const ALIGN_TOLERANCE_PX = 1;
const TRANSPARENT = 'rgba(0, 0, 0, 0)';
const OPAQUE = /^rgb\(/;
// 选中的底色（需求 0168）：叠一层半透明白的外观令牌
const SELECTED_TOKEN = '--oa-wash-4';

let fakeHost: FakeAgentsHost;

test.beforeAll(async () => {
  fakeHost = await startFakeAgentsHost();
});

test.afterAll(async () => {
  await fakeHost?.stop();
});

function backgroundOf(locator: Locator): Promise<string> {
  return locator.evaluate((element) => getComputedStyle(element).backgroundColor);
}

/** 外观令牌 `name` 当底色时算出来的颜色：在树里放一个临时元素量。 */
function tokenBackgroundIn(locator: Locator, name: string): Promise<string> {
  return locator.evaluate((element, token) => {
    const probe = document.createElement('div');
    probe.style.background = `var(${token})`;
    element.append(probe);
    const color = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return color;
  }, name);
}

/** 一段字的左边在哪（像素）。 */
function leftOfText(locator: Locator): Promise<number> {
  return locator.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    return range.getBoundingClientRect().left;
  });
}

/** `hint` 里那段字的左边跟 `left` 对齐：差一个像素以内。 */
async function expectTextStartsAt(hint: Locator, left: number): Promise<void> {
  expect(Math.abs((await leftOfText(hint)) - left)).toBeLessThanOrEqual(ALIGN_TOLERANCE_PX);
}

test('键盘走到分区标题：跟对话行一样有选中的底色和蓝色焦点框，不是全局的绿框（需求 0131）', async ({
  page,
}) => {
  const workbench = await TreePage.openConnected(page, fakeHost);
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
  // 底色有 0.12 秒的过渡，等它到位
  const selectedRowBackground = await tokenBackgroundIn(tree.body, SELECTED_TOKEN);
  await expect.poll(() => backgroundOf(row)).toBe(selectedRowBackground);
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
  const workbench = await TreePage.openConnected(page, fakeHost);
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

test('「显示更多」「收起」的字跟项目名对齐（照 Codex，需求 0131、0168）', async ({ page }) => {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const tree = await workbench.openTree();
  const project = await workbench.addProject(tree, await makeFolder(fakeHost, 'many'));
  for (let index = 0; index < MORE_THAN_SHOWN; index += 1) {
    await putConversation(fakeHost, project, { title: `对话 ${index}`, minutesAgo: index + 1 });
  }
  const more = tree.card.locator('[data-kind="showMore"]');
  await expect(more).toBeVisible();
  const projectRow = workbench.row(tree, projectKeyOf(project));
  const titleLeft = await leftOfText(projectRow.getByText(basename(project.path)));
  await expectTextStartsAt(more.locator('span'), titleLeft);
  await more.click(WITHOUT_SCROLLING);
  const less = tree.card.locator('[data-kind="showLess"]');
  await expect(less).toBeVisible();
  await expectTextStartsAt(less.locator('span'), titleLeft);
  await expect(projectRow).toBeVisible();
});

test('「加载更多」的字跟上面已归档对话的标题对齐（需求 0131）', async ({ page }) => {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const tree = await workbench.openTree();
  const project = await workbench.addProject(tree, await makeFolder(fakeHost, 'archived-many'));
  for (let index = 0; index < MORE_THAN_A_PAGE; index += 1) {
    await putConversation(fakeHost, project, {
      title: `归档的 ${index}`,
      archivedAt: hoursAgo(index + 1),
    });
  }
  await workbench.dispatchTab(tree.tabId, 'openArchived', { scope: null });
  const loadMore = tree.card.locator('[data-kind="loadMore"]');
  await expect(loadMore).toBeVisible();
  const titleLeft = await leftOfText(tree.body.getByTitle('归档的 0', { exact: true }));
  await expectTextStartsAt(loadMore.locator('span'), titleLeft);
});

test('悬停分区标题：没有底色，字变得跟对话标题一样亮（照 Codex，需求 0131、0168）', async ({
  page,
}) => {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const tree = await workbench.openTree();
  const project = await workbench.addProject(tree, await makeFolder(fakeHost, 'hover'));
  const agent = await putConversation(fakeHost, project, { title: '悬停看看' });
  const row = workbench.row(tree, conversationKeyOf(fakeHost.hostId, agent.id));
  await row.hover(WITHOUT_SCROLLING);
  // 悬停的底色有 0.12 秒的过渡，走完才是不透明的 rgb()
  await expect.poll(() => backgroundOf(row)).toMatch(OPAQUE);
  const titleColor = await row
    .getByText('悬停看看')
    .evaluate((element) => getComputedStyle(element).color);
  const header = workbench.row(tree, 'section/chats');
  await header.hover(WITHOUT_SCROLLING);
  await expect
    .poll(() => header.evaluate((element) => getComputedStyle(element).color))
    .toBe(titleColor);
  expect(await backgroundOf(header)).toBe(TRANSPARENT);
});

test('悬停顶上的「新对话」只亮这个按钮，整行和右边的搜索按钮不亮（需求 0131）', async ({
  page,
}) => {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const tree = await workbench.openTree();
  const newConversation = tree.card.getByRole('button', { name: '新对话', exact: true }).first();
  const search = tree.card.getByRole('button', { name: '搜索' });
  const topRow = newConversation.locator('xpath=..');
  await newConversation.hover(WITHOUT_SCROLLING);
  await expect.poll(() => backgroundOf(newConversation)).not.toBe(TRANSPARENT);
  expect(await backgroundOf(topRow)).toBe(TRANSPARENT);
  expect(await backgroundOf(search)).toBe(TRANSPARENT);
});
