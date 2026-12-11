// agent对话树照 Codex 侧栏重排（需求 0168）：顶上只有新对话和搜索、空着时的字、对齐、选中比悬停亮、已归档在最底下、搜索按列表的排法过滤
import { basename } from 'node:path';
import { startFakeAgentsHost, type FakeAgentsHost } from '@openatelier/testkit/node';
import { expect, test, type Locator } from '@playwright/test';
import { WITHOUT_SCROLLING } from '../canvas-shell/workbench-page.ts';
import {
  archivedEntryOf,
  conversationKeyOf,
  createLooseConversation,
  hoursAgo,
  makeFolder,
  projectKeyOf,
  putConversation,
  stateMarkOf,
  TreePage,
} from './tree-page.ts';

test.use({ locale: 'zh-CN' });

// 两个位置差一个像素以内算对齐（亚像素取整）
const ALIGN_TOLERANCE_PX = 1;
// 底色过渡 0.12 秒，多等一点
const TRANSITION_MS = 300;
// 选中比悬停至少亮这么多（0～255 的灰度），看得出差别
const VISIBLE_STEP = 16;

let fakeHost: FakeAgentsHost;

test.beforeAll(async () => {
  fakeHost = await startFakeAgentsHost();
});

test.afterAll(async () => {
  await fakeHost?.stop();
});

function leftOf(locator: Locator): Promise<number> {
  return locator.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    return range.getBoundingClientRect().left;
  });
}

async function expectSameLeft(first: Locator, second: Locator): Promise<void> {
  expect(Math.abs((await leftOf(first)) - (await leftOf(second)))).toBeLessThanOrEqual(
    ALIGN_TOLERANCE_PX,
  );
}

/** 元素在页面上的框；没画出来就报错。 */
async function boxOf(locator: Locator): Promise<{ readonly left: number; readonly right: number }> {
  const box = await locator.boundingBox();
  if (box === null) {
    throw new Error('元素没画出来');
  }
  return { left: box.x, right: box.x + box.width };
}

/** 图标的左边落在 `left`（差一个像素以内）。 */
async function expectIconAt(icon: Locator, left: number): Promise<void> {
  expect(Math.abs((await boxOf(icon)).left - left)).toBeLessThanOrEqual(ALIGN_TOLERANCE_PX);
}

/** `later` 整个在 `earlier` 右边。 */
async function expectRightOf(later: Locator, earlier: Locator): Promise<void> {
  expect((await boxOf(later)).left).toBeGreaterThanOrEqual((await boxOf(earlier)).right);
}

const CLEAR = 'rgba(0, 0, 0, 0)';

function channelsOf(color: string): number[] {
  return (color.match(/[\d.]+/gu) ?? []).map(Number);
}

/** 一行看起来有多亮：半透明的底色按不透明度跟往上第一层不透明的底色（卡片）混，取三色的平均（0～255）。 */
async function shownLightnessOf(row: Locator): Promise<number> {
  const [own, under] = await row.evaluate((element, clear) => {
    let base = element.parentElement;
    while (base !== null && getComputedStyle(base).backgroundColor === clear) {
      base = base.parentElement;
    }
    const baseColor = base === null ? clear : getComputedStyle(base).backgroundColor;
    return [getComputedStyle(element).backgroundColor, baseColor];
  }, CLEAR);
  const [red = 0, green = 0, blue = 0, alpha = 1] = channelsOf(own);
  const [baseRed = 0, baseGreen = 0, baseBlue = 0] = channelsOf(under);
  const mix = (value: number, base: number): number => value * alpha + base * (1 - alpha);
  return (mix(red, baseRed) + mix(green, baseGreen) + mix(blue, baseBlue)) / 3;
}

test('新开的树：顶上只有「新对话」和搜索，没有已归档；「项目」下面「暂无项目」、「对话」下面「暂无对话」，都跟分区名后面的字一列', async ({
  page,
}) => {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const tree = await workbench.openTree();
  const top = tree.card.locator('[data-agent-tree] > div').first();
  await expect(top.getByRole('button')).toHaveText(['新对话', '']);
  await expect(top.getByRole('button', { name: '搜索' })).toBeVisible();
  await expect(archivedEntryOf(tree)).toHaveCount(0);
  const noProjects = tree.card.getByText('暂无项目', { exact: true });
  const noChats = tree.card.getByText('暂无对话', { exact: true });
  await expect(noProjects).toBeVisible();
  await expect(noChats).toBeVisible();
  // 空着的提示跟「新对话」的字一列（图标一列让出来）
  await expectSameLeft(noProjects, top.getByText('新对话', { exact: true }));
  await expectSameLeft(noChats, noProjects);
});

test('键盘走到空着的分区标题：不悬停也看得到「＋」（需求 0168）', async ({ page }) => {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const tree = await workbench.openTree();
  const projects = workbench.row(tree, 'section/projects');
  const addProject = projects.getByRole('button', { name: '添加项目' });
  await workbench.page.mouse.move(0, 0);
  await expect(addProject).toBeHidden();
  await workbench.dispatchTab(tree.tabId, 'select', { key: 'section/chats' });
  await workbench.focusWithoutScrolling(workbench.row(tree, 'section/chats'));
  // 用键盘走过去：焦点框和按钮只在键盘走到时出（:focus-visible）
  await page.keyboard.press('ArrowUp');
  await expect(projects).toBeFocused();
  await expect(addProject).toBeVisible();
});

test('分区名在前、箭头在后；项目行没有箭头、不写个数，收起时右边是最要紧的状态', async ({
  page,
}) => {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const tree = await workbench.openTree();
  const project = await workbench.addProject(tree, await makeFolder(fakeHost, 'codex-look'));
  await putConversation(fakeHost, project, {
    title: '跑完没看',
    requiresAttention: true,
    attentionReason: 'finished',
  });
  const header = workbench.row(tree, 'section/projects');
  const name = header.getByText('项目', { exact: true });
  const chevron = header.locator('[data-open]');
  await expectRightOf(chevron, name);
  const projectRow = workbench.row(tree, projectKeyOf(project));
  await expect(projectRow.locator('[data-open]')).toHaveCount(0);
  await expect(projectRow).toHaveText(basename(project.path));
  await projectRow.click(WITHOUT_SCROLLING);
  await expect(projectRow).toHaveAttribute('aria-expanded', 'false');
  await workbench.page.mouse.move(0, 0);
  await expect(stateMarkOf(projectRow)).toHaveAttribute('data-state', 'unseen');
  await expectRightOf(stateMarkOf(projectRow), projectRow.getByText(basename(project.path)));
});

test('对齐：项目下、「置顶」里、「对话」分区里的对话都缩一格，图标跟项目名一列（需求 0169）；状态点在标题右边', async ({
  page,
}) => {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const tree = await workbench.openTree();
  const project = await workbench.addProject(tree, await makeFolder(fakeHost, 'aligned'));
  const inProject = await putConversation(fakeHost, project, {
    title: '项目里的',
    status: 'running',
  });
  const pinned = await putConversation(fakeHost, project, { title: '置顶的' });
  await workbench.dispatchTab(tree.tabId, 'setPinned', {
    hostId: fakeHost.hostId,
    agentId: pinned.id,
    isPinned: true,
  });
  const loose = await createLooseConversation(fakeHost, '不带目录的');
  try {
    const projectName = workbench
      .row(tree, projectKeyOf(project))
      .getByText(basename(project.path));
    const inProjectRow = workbench.row(tree, conversationKeyOf(fakeHost.hostId, inProject.id));
    const looseRow = workbench.row(tree, conversationKeyOf(fakeHost.hostId, loose.id));
    await expect(looseRow).toBeVisible();
    const nameLeft = await leftOf(projectName);
    const pinnedRow = workbench.row(tree, conversationKeyOf(fakeHost.hostId, pinned.id));
    await expectIconAt(inProjectRow.locator('[data-cli]'), nameLeft);
    await expectIconAt(pinnedRow.locator('[data-cli]'), nameLeft);
    await expectIconAt(looseRow.locator('[data-cli]'), nameLeft);
    await expectSameLeft(looseRow.getByText('不带目录的'), inProjectRow.getByText('项目里的'));
    await expectRightOf(stateMarkOf(inProjectRow), inProjectRow.getByText('项目里的'));
  } finally {
    // 假 host 在这个 worker 里一直开着，不删会出现在后面用例的「对话」分区里
    await fakeHost.control.removeAgent(loose.id);
  }
});

test('选中比悬停明显亮一档：选中的底色比悬停的亮', async ({ page }) => {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const tree = await workbench.openTree();
  const project = await workbench.addProject(tree, await makeFolder(fakeHost, 'selected'));
  const selected = await putConversation(fakeHost, project, { title: '选中的', minutesAgo: 1 });
  const hovered = await putConversation(fakeHost, project, { title: '悬停的', minutesAgo: 2 });
  const selectedKey = conversationKeyOf(fakeHost.hostId, selected.id);
  await workbench.dispatchTab(tree.tabId, 'select', { key: selectedKey });
  const hoveredRow = workbench.row(tree, conversationKeyOf(fakeHost.hostId, hovered.id));
  await hoveredRow.hover(WITHOUT_SCROLLING);
  const selectedRow = workbench.row(tree, selectedKey);
  await expect(selectedRow).toHaveAttribute('data-selected', 'true');
  // 底色有 0.12 秒的过渡，两个都停下来再比
  await page.waitForTimeout(TRANSITION_MS);
  const hoveredLightness = await shownLightnessOf(hoveredRow);
  expect(await shownLightnessOf(selectedRow)).toBeGreaterThan(hoveredLightness + VISIBLE_STEP);
});

test('有归档时列表最底下一行「已归档 N」，点它、在它上面按 ↩ 都进已归档视图', async ({ page }) => {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const tree = await workbench.openTree();
  const project = await workbench.addProject(tree, await makeFolder(fakeHost, 'entry'));
  await putConversation(fakeHost, project, { title: '还在的' });
  await putConversation(fakeHost, project, { title: '归档的', archivedAt: hoursAgo(1) });
  const entry = archivedEntryOf(tree);
  await expect(entry).toHaveText('已归档1');
  const rows = tree.body.locator('[data-row-key]');
  await expect(rows.last()).toHaveAttribute('data-kind', 'archivedEntry');
  await entry.click(WITHOUT_SCROLLING);
  await expect(tree.card.getByRole('button', { name: '已归档 1 个' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(entry).toBeVisible();
  await workbench.dispatchTab(tree.tabId, 'select', { key: 'archived/entry' });
  await workbench.focusWithoutScrolling(entry);
  await page.keyboard.press('Enter');
  await expect(tree.card.getByRole('button', { name: '已归档 1 个' })).toBeVisible();
});

test('搜索按列表的排法过滤：「项目」「对话」分区、项目行，命中的对话都跟列表一样缩一格；命中的字高亮', async ({
  page,
}) => {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const tree = await workbench.openTree();
  const project = await workbench.addProject(tree, await makeFolder(fakeHost, 'filter'));
  await putConversation(fakeHost, project, { title: '修复搜索框' });
  await putConversation(fakeHost, project, { title: '别的事' });
  const loose = await createLooseConversation(fakeHost, '随便搜搜');
  try {
    const projectName = workbench
      .row(tree, projectKeyOf(project))
      .getByText(basename(project.path));
    const listNameLeft = await leftOf(projectName);
    await workbench.dispatchTab(tree.tabId, 'openSearch', {});
    await workbench.dispatchTab(tree.tabId, 'setSearchQuery', { query: '搜' });
    const hits = tree.card.getByRole('option');
    await expect(hits).toHaveText([/修复搜索框/, /随便搜搜/]);
    const results = tree.card.getByRole('listbox');
    await expect(results.getByText('项目', { exact: true })).toBeVisible();
    await expect(results.getByText('对话', { exact: true })).toBeVisible();
    const resultName = results.getByText(basename(project.path), { exact: true });
    expect(Math.abs((await leftOf(resultName)) - listNameLeft)).toBeLessThanOrEqual(
      ALIGN_TOLERANCE_PX,
    );
    await expectIconAt(hits.first().locator('[data-cli]'), listNameLeft);
    await expectIconAt(hits.last().locator('[data-cli]'), listNameLeft);
    await expect(hits.first().locator('mark')).toHaveText('搜');
  } finally {
    await fakeHost.control.removeAgent(loose.id);
  }
});
