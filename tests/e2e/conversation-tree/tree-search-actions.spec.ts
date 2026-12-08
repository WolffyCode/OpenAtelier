// agent对话树的搜索结果能右键、有悬停按钮（需求 0133）：跟列表上的对话行同一份菜单和按钮，只是菜单里没有「选择」
import { startFakeAgentsHost, type FakeAgentsHost } from '@openatelier/testkit/node';
import { expect, test } from '@playwright/test';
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

test('右键搜索结果：这一行描一圈线、选中的结果不变，菜单跟列表上的一样但没有「选择」；选「重命名…」原地改名，改完焦点回到搜索框（需求 0133）', async ({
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
    /分叉成新对话…/,
    /拷贝/,
    /在访达中显示工作目录/,
    /重命名…/,
    /^归档/,
  ]);
  await page.getByRole('menuitem', { name: /重命名/ }).click(WITHOUT_SCROLLING);
  const box = hit.getByRole('textbox', { name: '对话标题' });
  await expect(box).toBeFocused();
  await page.keyboard.insertText('修登录页白屏');
  await page.keyboard.press('Enter');
  await expect(box).toHaveCount(0);
  await expect(hit).toContainText('修登录页白屏');
  await expect(tree.card.getByRole('searchbox')).toBeFocused();
});

test('悬停搜索结果：有「归档」和「更多」，置顶了的是「取消置顶」；「更多」开的菜单按 Esc 关掉焦点回搜索框，点「归档」这一项从结果里消失、底下出「撤销」（需求 0133）', async ({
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
  const pinnedHit = workbench.row(tree, conversationKeyOf(project.hostId, pinned.id));
  await pinnedHit.hover(WITHOUT_SCROLLING);
  await expect(pinnedHit.getByRole('button', { name: '取消置顶' })).toBeVisible();
  const doneHit = workbench.row(tree, conversationKeyOf(project.hostId, done.id));
  await doneHit.hover(WITHOUT_SCROLLING);
  await doneHit.getByRole('button', { name: '更多' }).click(WITHOUT_SCROLLING);
  await expect(page.getByRole('menu')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(tree.card.getByRole('searchbox')).toBeFocused();
  await doneHit.hover(WITHOUT_SCROLLING);
  await doneHit.getByRole('button', { name: '归档', exact: true }).click(WITHOUT_SCROLLING);
  await expect(doneHit).toHaveCount(0);
  await expect(
    tree.card.getByRole('status').filter({ hasText: '已归档「做完的这个」' }),
  ).toBeVisible();
  await expect(tree.card.getByRole('option')).toHaveCount(1);
});
