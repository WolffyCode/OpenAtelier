// agent对话树的搜索结果能右键、有悬停按钮（需求 0133）：跟列表上的对话行同一份菜单和按钮，只是菜单里没有「选择」
import { basename } from 'node:path';
import { startFakeAgentsHost, type FakeAgentsHost } from '@openatelier/testkit/node';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { WITHOUT_SCROLLING } from '../canvas-shell/workbench-page.ts';
import { conversationKeyOf, makeFolder, putConversation, TreePage } from './tree-page.ts';

test.use({ locale: 'zh-CN' });

let fakeHost: FakeAgentsHost;

test.beforeAll(async () => {
  fakeHost = await startFakeAgentsHost();
});

test.afterAll(async () => {
  await fakeHost?.stop();
});

/** 在这个元素上按下鼠标时，默认动作（把焦点挪过去、中键进自动滚动）有没有被挡掉。 */
function isMouseDownPrevented(target: Locator): Promise<boolean> {
  return target.evaluate((element) => {
    const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    element.dispatchEvent(press);
    return press.defaultPrevented;
  });
}

test('右键搜索结果：这一行描一圈线、选中的结果不变，菜单跟列表上的一样但没有「选择」；选「重命名…」原地改名，改完、按 Esc 取消，焦点都回到搜索框（需求 0133）', async ({
  page,
}) => {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const tree = await workbench.openTree();
  const project = await workbench.addProject(tree, await makeFolder(fakeHost, 'search-menu'));
  await putConversation(fakeHost, project, { title: '登录页加验证码', minutesAgo: 1 });
  const agent = await putConversation(fakeHost, project, {
    title: '修登录页闪烁',
    minutesAgo: 2,
  });
  await workbench.dispatchTab(tree.tabId, 'openSearch', {});
  await workbench.dispatchTab(tree.tabId, 'setSearchQuery', { query: '登录' });
  const hits = tree.card.getByRole('option');
  await expect(hits).toHaveCount(2);
  await expect(hits.first()).toHaveAttribute('aria-selected', 'true');
  const hit = workbench.row(tree, conversationKeyOf(project.hostId, agent.id));
  await hit.click({ button: 'right', ...WITHOUT_SCROLLING });
  await expect(hit).toHaveAttribute('data-menu-target', 'true');
  await expect(hits.first()).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('menu').getByRole('menuitem')).toHaveText([
    /在 agent对话框中打开/,
    /在新的 agent对话框中打开/,
    /置顶/,
    /标为未读/,
    /分叉成新对话…/,
    /拷贝/,
    /导出为 Markdown 文件…/,
    /在访达中显示工作目录/,
    /重命名…/,
    /^归档/,
  ]);
  await page.getByRole('menuitem', { name: /重命名/ }).click(WITHOUT_SCROLLING);
  const box = hit.getByRole('textbox', { name: '对话标题' });
  await expect(box).toBeFocused();
  // 结果行上按下鼠标不挪焦点，只有改名框照常能点进去
  expect(await isMouseDownPrevented(box)).toBe(false);
  await page.keyboard.insertText('修登录页白屏');
  await page.keyboard.press('Enter');
  await expect(box).toHaveCount(0);
  await expect(hit).toContainText('修登录页白屏');
  const searchBox = tree.card.getByRole('searchbox');
  await expect(searchBox).toBeFocused();
  // 改名框里的 Esc 只取消改名，不往外传去退出搜索
  await hit.click({ button: 'right', ...WITHOUT_SCROLLING });
  await page.getByRole('menuitem', { name: /重命名/ }).click(WITHOUT_SCROLLING);
  await expect(box).toBeFocused();
  await page.keyboard.insertText('不要这个标题');
  await page.keyboard.press('Escape');
  await expect(box).toHaveCount(0);
  await expect(hit).toContainText('修登录页白屏');
  await expect(searchBox).toBeFocused();
});

test('悬停搜索结果：有「归档」和「更多」，置顶了的是「取消置顶」；「更多」开的菜单按 Esc 关掉、点「取消置顶」、点「归档」以后焦点都还在搜索框，归档的那一项从结果里消失、底下出「撤销」（需求 0133）', async ({
  page,
}) => {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const tree = await workbench.openTree();
  const project = await workbench.addProject(tree, await makeFolder(fakeHost, 'search-hover'));
  const done = await putConversation(fakeHost, project, { title: '做完的这个', minutesAgo: 1 });
  const pinned = await putConversation(fakeHost, project, { title: '置顶的这个', minutesAgo: 2 });
  await workbench.dispatchTab(tree.tabId, 'setPinned', {
    hostId: project.hostId,
    agentId: pinned.id,
    isPinned: true,
  });
  await workbench.dispatchTab(tree.tabId, 'openSearch', {});
  await workbench.dispatchTab(tree.tabId, 'setSearchQuery', { query: '这个' });
  const searchBox = tree.card.getByRole('searchbox');
  const pinnedHit = workbench.row(tree, conversationKeyOf(project.hostId, pinned.id));
  await pinnedHit.hover(WITHOUT_SCROLLING);
  const unpin = pinnedHit.getByRole('button', { name: '取消置顶' });
  await unpin.click(WITHOUT_SCROLLING);
  // 这一行还在、没被拿掉：焦点要一直没离开搜索框
  await expect(unpin).toHaveCount(0);
  await expect(pinnedHit).toBeVisible();
  await expect(searchBox).toBeFocused();
  const doneHit = workbench.row(tree, conversationKeyOf(project.hostId, done.id));
  const archive = doneHit.getByRole('button', { name: '归档', exact: true });
  await doneHit.hover(WITHOUT_SCROLLING);
  // 在结果行和它的按钮上按下鼠标，焦点不离开搜索框（结果行拿不了焦点）
  expect(await isMouseDownPrevented(doneHit)).toBe(true);
  expect(await isMouseDownPrevented(archive)).toBe(true);
  // 结果以外的地方（组名、底下那行字）也一样
  await tree.card.getByText(basename(project.path), { exact: true }).click(WITHOUT_SCROLLING);
  await expect(searchBox).toBeFocused();
  await tree.card.getByText(/个结果/).click(WITHOUT_SCROLLING);
  await expect(searchBox).toBeFocused();
  await doneHit.hover(WITHOUT_SCROLLING);
  await doneHit.getByRole('button', { name: '更多' }).click(WITHOUT_SCROLLING);
  await expect(page.getByRole('menu')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(searchBox).toBeFocused();
  await doneHit.hover(WITHOUT_SCROLLING);
  await archive.click(WITHOUT_SCROLLING);
  await expect(doneHit).toHaveCount(0);
  await expect(searchBox).toBeFocused();
  await expect(
    tree.card.getByRole('status').filter({ hasText: '已归档「做完的这个」' }),
  ).toBeVisible();
  await expect(tree.card.getByRole('option')).toHaveCount(1);
});

test('在跑的搜索结果「停止并归档…」：底下的确认条拿着焦点，取消、确认以后焦点都回到搜索框（需求 0133）', async ({
  page,
}) => {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const tree = await workbench.openTree();
  const project = await workbench.addProject(tree, await makeFolder(fakeHost, 'search-stop'));
  const running = await putConversation(fakeHost, project, {
    title: '还在跑的这个',
    status: 'running',
  });
  await workbench.dispatchTab(tree.tabId, 'openSearch', {});
  await workbench.dispatchTab(tree.tabId, 'setSearchQuery', { query: '这个' });
  const searchBox = tree.card.getByRole('searchbox');
  const hit = workbench.row(tree, conversationKeyOf(project.hostId, running.id));
  const confirmBar = tree.card.getByRole('alertdialog');
  const stopAndArchive = async (): Promise<void> => {
    await hit.click({ button: 'right', ...WITHOUT_SCROLLING });
    await page.getByRole('menuitem', { name: /停止并归档/ }).click(WITHOUT_SCROLLING);
    await expect(confirmBar.getByRole('button', { name: '停止并归档' })).toBeFocused();
  };
  await stopAndArchive();
  await page.keyboard.press('Escape');
  await expect(confirmBar).toHaveCount(0);
  await expect(hit).toBeVisible();
  await expect(searchBox).toBeFocused();
  await stopAndArchive();
  await page.keyboard.press('Enter');
  await expect(confirmBar).toHaveCount(0);
  await expect(hit).toHaveCount(0);
  await expect(searchBox).toBeFocused();
});

/**
 * 树上一个对话拿着焦点（选中的就是它）。`archiveAndRedraw` 在别处把它归档、再让树画一遍，等画完以后的检查跑过。
 */
async function focusedConversation(page: Page, folderName: string) {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const tree = await workbench.openTree();
  const project = await workbench.addProject(tree, await makeFolder(fakeHost, folderName));
  const focused = await putConversation(fakeHost, project, { title: '拿过焦点的', minutesAgo: 1 });
  const other = await putConversation(fakeHost, project, { title: '另一个', minutesAgo: 2 });
  const keyOf = (agentId: string): string => conversationKeyOf(project.hostId, agentId);
  const row = workbench.row(tree, keyOf(focused.id));
  await workbench.dispatchTab(tree.tabId, 'select', { key: keyOf(focused.id) });
  await workbench.focusWithoutScrolling(row);
  await expect(row).toBeFocused();
  const archiveAndRedraw = async (): Promise<void> => {
    await fakeHost.control.putAgent({ ...focused, archivedAt: new Date().toISOString() });
    await expect(row).toHaveCount(0);
    await workbench.dispatchTab(tree.tabId, 'select', { key: keyOf(other.id) });
    await page.evaluate(
      () => new Promise((settle) => requestAnimationFrame(() => setTimeout(settle, 0))),
    );
  };
  return { workbench, archiveAndRedraw };
}

function isFocusOnPage(page: Page): Promise<boolean> {
  return page.evaluate(() => document.activeElement === document.body);
}

test('焦点离开树以后（点了空白处），树里拿过焦点的那一行在别处被归档、树重画，焦点不被拉回树上（需求 0133）', async ({
  page,
}) => {
  const { archiveAndRedraw } = await focusedConversation(page, 'leave-tree');
  // 像点了画布空白处：焦点回到页面本身
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  });
  await expect.poll(() => isFocusOnPage(page)).toBe(true);
  await archiveAndRedraw();
  expect(await isFocusOnPage(page)).toBe(true);
});

test('焦点先去了树外面的东西（另一张卡上的按钮）、再从那儿离开以后，树里拿过焦点的那一行在别处被归档、树重画，焦点不被拉回树上（需求 0133）', async ({
  page,
}) => {
  const { workbench, archiveAndRedraw } = await focusedConversation(page, 'focus-elsewhere');
  const elsewhere = await workbench.openTree();
  // 焦点挪到另一张卡上的「新对话」按钮，再从那儿离开：离开时这棵树已经不在焦点的路上了
  const outside = elsewhere.card.getByRole('button', { name: '新对话', exact: true }).first();
  await workbench.focusWithoutScrolling(outside);
  await expect(outside).toBeFocused();
  await outside.evaluate((element) => {
    if (element instanceof HTMLElement) {
      element.blur();
    }
  });
  await expect.poll(() => isFocusOnPage(page)).toBe(true);
  await archiveAndRedraw();
  expect(await isFocusOnPage(page)).toBe(true);
});
