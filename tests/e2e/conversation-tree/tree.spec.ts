// agent对话树的端到端（需求 0027、0043、0085）：真实页面接 testkit 的假 host，测试经假 host 的控制服务摆对话、推状态。
// 要真实回合的（回复、跑完）在主链路验收里测；这里的「跑完」是测试把对话的状态改掉。
import { readdir, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { startFakeAgentsHost, type FakeAgentsHost } from '@openatelier/testkit/node';
import { expect, test } from '@playwright/test';
import { WITHOUT_SCROLLING } from '../canvas-shell/workbench-page.ts';
import { installClipboardProbe } from '../clipboard-page.ts';
import { dispatchPicker, pickerState } from '../file-picker/picker-page.ts';
import {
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

// 一个 worker 一台假 host；同一个文件里的用例按顺序跑，各用各的目录和树
let fakeHost: FakeAgentsHost;

test.beforeAll(async () => {
  fakeHost = await startFakeAgentsHost();
});

test.afterAll(async () => {
  await fakeHost?.stop();
});

test('对话服务还在启动时顶上黄条、不闪「暂时为空」；起好以后黄条消失，「项目」「对话」都写着暂时为空', async ({
  page,
}) => {
  const workbench = new TreePage(page);
  await workbench.open();
  const tree = await workbench.openTree();
  await fakeHost.control.setServiceStatus('agents', { available: false, reason: 'starting' });
  try {
    await workbench.connect(fakeHost);
    await expect(tree.card.getByRole('status')).toHaveText('对话服务启动中…');
    await expect(tree.card.getByText('暂时为空', { exact: true })).toHaveCount(0);
  } finally {
    await fakeHost.control.setServiceStatus('agents', { available: true });
  }
  await expect(tree.card.getByRole('status')).toHaveCount(0);
  // 顶上一行「新对话」；两个分区空着时标题右边的 ＋ 常显：「对话」的 ＋ 也叫新对话，「项目」的叫添加项目
  await expect(tree.card.getByRole('button', { name: '新对话', exact: true })).toHaveCount(2);
  await expect(tree.card.getByRole('button', { name: '添加项目' })).toBeVisible();
  await expect(tree.card.getByRole('button', { name: '搜索' })).toBeVisible();
  await expect(workbench.row(tree, 'section/projects')).toBeVisible();
  await expect(workbench.row(tree, 'section/chats')).toBeVisible();
  await expect(tree.card.getByText('暂时为空', { exact: true })).toHaveCount(2);
});

test('从新增卡片的宫格里选 agent对话树：卡占满画布高，宽 8 列，左上角那一列不动（需求 0132、0153）', async ({
  page,
}) => {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const cardId = await workbench.createCardByRightClick({ col: 3, row: 5 }, 'agent对话树');
  await workbench.expectCardAt(cardId, { col: 3, row: 0, w: 8, h: 16 });
});

test('加项目：按路径打开目录，加到「项目」里、展开、闪一下；目录里已有的对话按最后发消息的时间列出来，新的在上', async ({
  page,
}) => {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const tree = await workbench.openTree();
  const path = await makeFolder(fakeHost, 'repo');
  const project = await workbench.addProject(tree, path);
  const projectRow = workbench.row(tree, projectKeyOf(project));
  await expect(projectRow).toHaveAttribute('aria-expanded', 'true');
  await expect(projectRow).toHaveAttribute('data-flash', 'true');
  await expect(projectRow).toContainText(basename(path));
  await expect(projectRow).toHaveAttribute('title', project.path);
  await projectRow.hover(WITHOUT_SCROLLING);
  await expect(projectRow.getByRole('button', { name: '在这个目录新建对话' })).toBeVisible();
  await expect(projectRow.getByRole('button', { name: '更多' })).toBeVisible();
  await putConversation(fakeHost, project, { title: '旧的对话', minutesAgo: 30 });
  await putConversation(fakeHost, project, { title: '新的对话', minutesAgo: 2 });
  await expect(tree.card.locator('[data-kind="conversation"]')).toHaveText([
    // 行尾的时间按页面上每隔一会儿才走一下的「现在」算，差一分钟以内都对
    /新的对话\d+ 分钟/,
    /旧的对话\d+ 分钟/,
  ]);
});

test('添加失败：路径不存在时树上提示原因，点「知道了」关掉，树上没多出项目', async ({ page }) => {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const tree = await workbench.openTree();
  const missingPath = join(fakeHost.userHome, 'no-such-folder');
  await workbench.dispatchTab(tree.tabId, 'addProject', { path: missingPath });
  const notice = tree.card.getByRole('alert');
  await expect(notice).toContainText('没能添加这个目录：');
  await notice.getByRole('button', { name: '知道了' }).click(WITHOUT_SCROLLING);
  await expect(notice).toHaveCount(0);
  await expect(tree.card.locator('[data-kind="project"]')).toHaveCount(0);
});

test('状态：在跑时转圈，跑完没看变蓝点；两棵树加同一个目录，列同一批对话、一起变', async ({
  page,
}) => {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const first = await workbench.openTree();
  const second = await workbench.openTree();
  const path = await makeFolder(fakeHost, 'shared');
  const project = await workbench.addProject(first, path);
  await workbench.addProject(second, path);
  const agent = await putConversation(fakeHost, project, { status: 'running' });
  const key = conversationKeyOf(project.hostId, agent.id);
  for (const tree of [first, second]) {
    await expect(stateMarkOf(workbench.row(tree, key))).toHaveAttribute('data-state', 'running');
  }
  await fakeHost.control.patchAgent(agent.id, {
    status: 'idle',
    requiresAttention: true,
    attentionReason: 'finished',
  });
  for (const tree of [first, second]) {
    await expect(stateMarkOf(workbench.row(tree, key))).toHaveAttribute('data-state', 'unseen');
  }
});

test('连不上后台：列表保留、变暗，红条倒数到下一次重试；点「立即重试」连回来，红条消失', async ({
  page,
}) => {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const tree = await workbench.openTree();
  const project = await workbench.addProject(tree, await makeFolder(fakeHost, 'offline'));
  const agent = await putConversation(fakeHost, project, { title: '断线前的对话' });
  const row = workbench.row(tree, conversationKeyOf(project.hostId, agent.id));
  await expect(row).toBeVisible();
  fakeHost.cut();
  try {
    await expect(tree.card.getByRole('alert')).toContainText(/连不上后台 · \d+ 秒后重试/);
    await expect(tree.body).toHaveAttribute('data-dim', 'true');
    await expect(row).toBeVisible();
  } finally {
    fakeHost.restore();
  }
  await tree.card.getByRole('button', { name: '立即重试' }).click(WITHOUT_SCROLLING);
  await expect(tree.card.getByRole('alert')).toHaveCount(0, { timeout: 15_000 });
  await expect(tree.body).toHaveAttribute('data-dim', 'false');
});

test('右键在跑的对话：这一行描一圈线、选中不变，菜单分组照效果稿；选「停止这一轮回复」后台收到停止，转圈消失，「停止并归档…」变回「归档」', async ({
  page,
}) => {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const tree = await workbench.openTree();
  const project = await workbench.addProject(tree, await makeFolder(fakeHost, 'stop'));
  const agent = await putConversation(fakeHost, project, { status: 'running' });
  const row = workbench.row(tree, conversationKeyOf(project.hostId, agent.id));
  const projectRow = workbench.row(tree, projectKeyOf(project));
  await expect(stateMarkOf(row)).toHaveAttribute('data-state', 'running');
  await workbench.dispatchTab(tree.tabId, 'select', { key: projectKeyOf(project) });
  await expect(projectRow).toHaveAttribute('aria-selected', 'true');
  await row.click({ button: 'right', ...WITHOUT_SCROLLING });
  await expect(row).toHaveAttribute('data-menu-target', 'true');
  await expect(projectRow).toHaveAttribute('aria-selected', 'true');
  const menu = page.getByRole('menu');
  await expect(menu.getByRole('menuitem')).toHaveText([
    /在 agent对话框中打开/,
    /在新的 agent对话框中打开/,
    /置顶/,
    /^选择/,
    /分叉成新对话…/,
    /拷贝/,
    /导出为 Markdown 文件…/,
    /在访达中显示工作目录/,
    /重命名…/,
    /停止这一轮回复/,
    /停止并归档…/,
  ]);
  await expect(menu.getByRole('separator')).toHaveCount(4);
  await page.getByRole('menuitem', { name: /停止这一轮回复/ }).click(WITHOUT_SCROLLING);
  await expect(row).not.toHaveAttribute('data-menu-target', 'true');
  await expect(stateMarkOf(row)).toHaveCount(0);
  await row.click({ button: 'right', ...WITHOUT_SCROLLING });
  await expect(page.getByRole('menuitem', { name: /停止这一轮回复/ })).toHaveCount(0);
  await expect(page.getByRole('menuitem', { name: /^归档/ })).toBeVisible();
  await page.keyboard.press('Escape');
  expect(await fakeHost.control.calls()).toContainEqual({
    service: 'agents',
    method: 'cancel',
    input: { agentId: agent.id },
  });
});

test('移除项目只影响这一棵树：目录和对话都还在，另一棵照旧', async ({ page }) => {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const first = await workbench.openTree();
  const second = await workbench.openTree();
  const path = await makeFolder(fakeHost, 'remove');
  const project = await workbench.addProject(first, path);
  await workbench.addProject(second, path);
  const agent = await putConversation(fakeHost, project, { title: '留着的对话' });
  const key = conversationKeyOf(project.hostId, agent.id);
  await workbench
    .row(first, projectKeyOf(project))
    .click({ button: 'right', ...WITHOUT_SCROLLING });
  await page.getByRole('menuitem', { name: /从这棵树移除/ }).click(WITHOUT_SCROLLING);
  await expect(workbench.row(first, projectKeyOf(project))).toHaveCount(0);
  await expect(workbench.row(second, key)).toContainText('留着的对话');
});

test('一个项目超过 5 个对话：先列最新的 5 个和要看的，其余收进「显示更多」，点了全部列出', async ({
  page,
}) => {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const tree = await workbench.openTree();
  const project = await workbench.addProject(tree, await makeFolder(fakeHost, 'many'));
  for (let index = 1; index <= 7; index += 1) {
    await putConversation(fakeHost, project, { title: `第 ${index} 个`, minutesAgo: index });
  }
  const conversations = tree.card.locator('[data-kind="conversation"]');
  await expect(conversations).toHaveCount(5);
  const showMore = tree.card.getByText('显示更多（还有 2 个）');
  await showMore.click(WITHOUT_SCROLLING);
  await expect(conversations).toHaveCount(7);
  await expect(tree.card.getByText('收起', { exact: true })).toBeVisible();
});

test('搜索：⌘F 打开搜索框，按标题和项目名边打边筛、不分大小写、命中的字高亮；↑↓ 选、↩ 打开；Esc 先清空再退出', async ({
  page,
}) => {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const tree = await workbench.openTree();
  const project = await workbench.addProject(tree, await makeFolder(fakeHost, 'search'));
  const login = await putConversation(fakeHost, project, { title: 'Login page', minutesAgo: 1 });
  const logout = await putConversation(fakeHost, project, { title: 'Logout flow', minutesAgo: 2 });
  await putConversation(fakeHost, project, { title: 'Docs', minutesAgo: 3 });
  await workbench.focusWithoutScrolling(workbench.row(tree, projectKeyOf(project)));
  await page.keyboard.press('Meta+F');
  const box = tree.card.getByRole('searchbox');
  await expect(box).toBeFocused();
  await page.keyboard.type('LOG');
  const results = tree.card.getByRole('option');
  await expect(results).toHaveText([/Login page/, /Logout flow/]);
  await expect(results.first().locator('mark')).toHaveText('Log');
  await expect(tree.card.getByText(/2 个结果/)).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(results.nth(1)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Enter');
  await expect
    .poll(() => workbench.selectedKeyOf(tree))
    .toBe(conversationKeyOf(project.hostId, logout.id));
  await page.keyboard.type('zzz');
  await expect(tree.card.getByText('没有找到「LOGzzz」')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(box).toHaveValue('');
  await page.keyboard.press('Escape');
  await expect(box).toHaveCount(0);
  await expect(workbench.row(tree, conversationKeyOf(project.hostId, login.id))).toBeVisible();
});

test('搜索框只有一圈框；框右边「退出搜索」回到树，点开一个结果、焦点去了别处也能点它回来', async ({
  page,
}) => {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const tree = await workbench.openTree();
  const project = await workbench.addProject(tree, await makeFolder(fakeHost, 'search-exit'));
  const hello = await putConversation(fakeHost, project, { title: 'Hello', minutesAgo: 1 });
  await workbench.focusWithoutScrolling(workbench.row(tree, projectKeyOf(project)));
  await page.keyboard.press('Meta+F');
  const box = tree.card.getByRole('searchbox');
  await expect(box).toBeFocused();
  // 框自己画一圈；输入框拿着焦点时不能再叠一圈全局的焦点框
  expect(await box.evaluate((input) => getComputedStyle(input).outlineStyle)).toBe('none');
  await page.keyboard.type('hel');
  await tree.card.getByRole('option', { name: /Hello/ }).click(WITHOUT_SCROLLING);
  await tree.card.getByRole('button', { name: '退出搜索' }).click(WITHOUT_SCROLLING);
  await expect(box).toHaveCount(0);
  await expect(workbench.row(tree, conversationKeyOf(project.hostId, hello.id))).toBeVisible();
});

test('键盘：↑↓ 在行之间走，←→ 收起展开，在对话上 ← 回到它的项目；⇧F10 打开这一行的菜单，按字母选、Esc 关', async ({
  page,
}) => {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const tree = await workbench.openTree();
  const project = await workbench.addProject(tree, await makeFolder(fakeHost, 'keys'));
  const agent = await putConversation(fakeHost, project, { title: '键盘走到的对话' });
  const projectRow = workbench.row(tree, projectKeyOf(project));
  const conversationRow = workbench.row(tree, conversationKeyOf(project.hostId, agent.id));
  await expect(conversationRow).toBeVisible();
  await workbench.focusWithoutScrolling(projectRow);
  await page.keyboard.press('ArrowDown');
  await expect(conversationRow).toHaveAttribute('aria-selected', 'true');
  await expect(conversationRow).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(projectRow).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowLeft');
  await expect(projectRow).toHaveAttribute('aria-expanded', 'false');
  await expect(conversationRow).toHaveCount(0);
  await page.keyboard.press('ArrowRight');
  await expect(projectRow).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Shift+F10');
  const menu = page.getByRole('menu');
  await expect(menu.getByRole('menuitem')).toHaveText([
    /在这个目录新建对话/,
    /在访达中显示/,
    /拷贝路径/,
    /从这棵树移除/,
  ]);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(projectRow).toBeVisible();
  await page.keyboard.press('ArrowUp');
  await expect(workbench.row(tree, 'section/projects')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Shift+F10');
  await expect(menu.getByRole('menuitem')).toHaveText([/添加项目/, /全部展开/, /全部收起/]);
  await page.keyboard.press('c');
  await expect(menu).toHaveCount(0);
  await expect(projectRow).toHaveAttribute('aria-expanded', 'false');
});

test('收起的项目标题上显示里面最要紧的状态：需要输入 > 失败 > 运行中 > 待查看', async ({
  page,
}) => {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const tree = await workbench.openTree();
  const project = await workbench.addProject(tree, await makeFolder(fakeHost, 'urgent'));
  await putConversation(fakeHost, project, {
    requiresAttention: true,
    attentionReason: 'finished',
  });
  const running = await putConversation(fakeHost, project, { status: 'running' });
  const projectRow = workbench.row(tree, projectKeyOf(project));
  await expect(tree.card.locator('[data-kind="conversation"]')).toHaveCount(2);
  await projectRow.locator('[data-open]').click(WITHOUT_SCROLLING);
  await expect(projectRow).toHaveAttribute('aria-expanded', 'false');
  await expect(stateMarkOf(projectRow)).toHaveAttribute('data-state', 'running');
  await fakeHost.control.patchAgent(running.id, {
    pendingPermissions: [{ id: 'request-1', provider: 'claude', name: 'Bash', kind: 'tool' }],
  });
  await expect(stateMarkOf(projectRow)).toHaveAttribute('data-state', 'needsInput');
});

test('树用掉的 Esc（退出搜索）不还原放大的卡；树没用到的 Esc 照旧交给外壳还原', async ({
  page,
}) => {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const tree = await workbench.openTree();
  await workbench.cardButton(tree.cardId, '放大').click(WITHOUT_SCROLLING);
  await expect(tree.card).toHaveAttribute('data-maximized', 'true');
  await workbench.focusWithoutScrolling(workbench.row(tree, 'section/projects'));
  await page.keyboard.press('Meta+F');
  await expect(tree.card.getByRole('searchbox')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(tree.card.getByRole('searchbox')).toHaveCount(0);
  await expect(tree.card).toHaveAttribute('data-maximized', 'true');
  await page.keyboard.press('Escape');
  await expect(tree.card).toHaveAttribute('data-maximized', 'false');
});

test('加了哪些项目、先后、哪些收起存在这个页签里：刷新页面后照旧', async ({ page }) => {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const tree = await workbench.openTree();
  const first = await workbench.addProject(tree, await makeFolder(fakeHost, 'kept-a'));
  const second = await workbench.addProject(tree, await makeFolder(fakeHost, 'kept-b'));
  const firstRow = workbench.row(tree, projectKeyOf(first));
  await firstRow.locator('[data-open]').click(WITHOUT_SCROLLING);
  await expect(firstRow).toHaveAttribute('aria-expanded', 'false');
  await workbench.flushStorage();
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await workbench.connect(fakeHost);
  await expect(tree.card.locator('[data-kind="project"]')).toHaveText([
    new RegExp(basename(first.path)),
    new RegExp(basename(second.path)),
  ]);
  await expect(firstRow).toHaveAttribute('aria-expanded', 'false');
  await expect(workbench.row(tree, projectKeyOf(second))).toHaveAttribute('aria-expanded', 'true');
});

test('不带目录的对话出现在每一棵树的「对话」分区里，私有目录不当项目显示', async ({ page }) => {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const first = await workbench.openTree();
  const second = await workbench.openTree();
  const agent = await createLooseConversation(fakeHost, '随手问一句');
  try {
    const key = conversationKeyOf(fakeHost.hostId, agent.id);
    for (const tree of [first, second]) {
      await expect(workbench.row(tree, key)).toContainText('随手问一句');
      await expect(tree.card.locator('[data-kind="project"]')).toHaveCount(0);
      await expect(tree.card.getByText('暂时为空', { exact: true })).toHaveCount(1);
    }
  } finally {
    // 假 host 在这个 worker 里一直开着，不删会出现在后面用例的「对话」分区里
    await fakeHost.control.removeAgent(agent.id);
  }
});

test('点一行在 agent对话框里打开它；再点同一行切到已经开着的页签、不重开；右键「在新的 agent对话框中打开」总是新开一张', async ({
  page,
}) => {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const tree = await workbench.openTree();
  const project = await workbench.addProject(tree, await makeFolder(fakeHost, 'open'));
  const agent = await putConversation(fakeHost, project, { title: '要打开的对话' });
  const row = workbench.row(tree, conversationKeyOf(project.hostId, agent.id));
  const target = { hostId: project.hostId, agentId: agent.id };
  await row.click(WITHOUT_SCROLLING);
  await expect
    .poll(async () => (await workbench.chatTabs()).map((tab) => tab.params))
    .toEqual([target]);
  const [opened] = await workbench.chatTabs();
  await expect(workbench.header(opened?.cardId ?? '')).toContainText('要打开的对话');
  await expect(row).toHaveAttribute('aria-selected', 'true');
  await row.click(WITHOUT_SCROLLING);
  await expect.poll(async () => (await workbench.chatTabs()).length).toBe(1);
  await row.click({ button: 'right', ...WITHOUT_SCROLLING });
  await page.getByRole('menuitem', { name: /在新的 agent对话框中打开/ }).click(WITHOUT_SCROLLING);
  await expect
    .poll(async () => new Set((await workbench.chatTabs()).map((tab) => tab.cardId)).size)
    .toBe(2);
});

test('新对话：顶上「新对话」、⇧⌘O 在 agent对话框里开不放项目的草稿，项目行 ✎ 开放进这个项目的草稿；发出去之前树上不多一行、后台什么都不建', async ({
  page,
}) => {
  // 调用记录是这个 worker 里假 host 的全部记录，先清掉前面用例留下的
  await fakeHost.control.clearCalls();
  const workbench = await TreePage.openConnected(page, fakeHost);
  const tree = await workbench.openTree();
  const project = await workbench.addProject(tree, await makeFolder(fakeHost, 'drafts'));
  await tree.card
    .getByRole('button', { name: '新对话', exact: true })
    .first()
    .click(WITHOUT_SCROLLING);
  await expect.poll(async () => (await workbench.chatTabs()).length).toBe(1);
  const [first] = await workbench.chatTabs();
  await expect(workbench.header(first?.cardId ?? '')).toContainText('新对话');
  await expect.poll(() => workbench.draftWorkspaceOf(first?.tabId ?? '')).toBeNull();

  const projectRow = workbench.row(tree, projectKeyOf(project));
  await workbench.focusWithoutScrolling(projectRow);
  await page.keyboard.press('Meta+Shift+O');
  await expect.poll(async () => (await workbench.chatTabs()).length).toBe(2);

  await projectRow.hover(WITHOUT_SCROLLING);
  await projectRow.getByRole('button', { name: '在这个目录新建对话' }).click(WITHOUT_SCROLLING);
  await expect.poll(async () => (await workbench.chatTabs()).length).toBe(3);
  const third = (await workbench.chatTabs()).at(-1);
  await expect.poll(() => workbench.draftWorkspaceOf(third?.tabId ?? '')).toBe(project.workspaceId);
  await expect(tree.card.locator('[data-kind="conversation"]')).toHaveCount(0);
  expect((await fakeHost.control.calls()).filter(({ method }) => method === 'create')).toEqual([]);
});

test('点「项目」的 ＋ 弹文件选择器：选一个目录加进来；这棵树已有的目录选不了；取消就什么都不变', async ({
  page,
}) => {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const tree = await workbench.openTree();
  const folder = await makeFolder(fakeHost, 'picked');
  // 「项目」里有了项目以后「添加项目」是悬停才出的按钮：先把鼠标移到标题上，不靠上一次点完鼠标还停在那
  const enterFolder = async (path: string): Promise<void> => {
    await workbench.row(tree, 'section/projects').hover(WITHOUT_SCROLLING);
    await tree.card.getByRole('button', { name: '添加项目' }).click(WITHOUT_SCROLLING);
    await expect.poll(async () => (await pickerState(page)) !== undefined).toBe(true);
    await dispatchPicker(page, 'enter', { path });
    await expect.poll(async () => (await pickerState(page))?.listing.status).toBe('complete');
  };
  await enterFolder(folder);
  await dispatchPicker(page, 'confirm', {});
  await expect.poll(() => pickerState(page)).toBeUndefined();
  const projects = tree.card.locator('[data-kind="project"]');
  await expect(projects).toHaveText([new RegExp(basename(folder))]);

  // 树里存的是 host 规范化过的路径（临时目录在 macOS 上是符号链接），选择器按它标「已在这棵树里」
  const [added] = await workbench.projects(tree);
  await enterFolder(added?.path ?? folder);
  await dispatchPicker(page, 'confirm', {});
  await expect.poll(async () => (await pickerState(page)) !== undefined).toBe(true);
  await dispatchPicker(page, 'cancel', {});
  await expect.poll(() => pickerState(page)).toBeUndefined();
  await expect(projects).toHaveCount(1);
});

test('改名：右键「重命名…」标题原地变成输入框、全选着；↩ 保存，两棵树和 agent对话框的标题一起变；Esc 不改；点别处也保存', async ({
  page,
}) => {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const first = await workbench.openTree();
  const second = await workbench.openTree();
  const path = await makeFolder(fakeHost, 'rename');
  const project = await workbench.addProject(first, path);
  await workbench.addProject(second, path);
  const agent = await putConversation(fakeHost, project, { title: '原来的标题' });
  const key = conversationKeyOf(project.hostId, agent.id);
  const row = workbench.row(first, key);
  await row.click(WITHOUT_SCROLLING);
  await expect.poll(async () => (await workbench.chatTabs()).length).toBe(1);
  const [chatTab] = await workbench.chatTabs();
  const chatHeader = workbench.header(chatTab?.cardId ?? '');
  await expect(chatHeader).toContainText('原来的标题');
  await row.click({ button: 'right', ...WITHOUT_SCROLLING });
  await page.getByRole('menuitem', { name: /重命名/ }).click(WITHOUT_SCROLLING);
  const box = row.getByRole('textbox', { name: '对话标题' });
  await expect(box).toBeFocused();
  await expect(box).toHaveValue('原来的标题');
  expect(
    await box.evaluate((input) => input instanceof HTMLInputElement && input.selectionEnd),
  ).toBe('原来的标题'.length);
  await page.keyboard.insertText('新的标题');
  await page.keyboard.press('Enter');
  await expect(box).toHaveCount(0);
  for (const tree of [first, second]) {
    await expect(workbench.row(tree, key)).toContainText('新的标题');
  }
  await expect(chatHeader).toContainText('新的标题');
  await expect(row).toBeFocused();

  await row.click({ button: 'right', ...WITHOUT_SCROLLING });
  await page.getByRole('menuitem', { name: /重命名/ }).click(WITHOUT_SCROLLING);
  await page.keyboard.insertText('不要这个');
  await page.keyboard.press('Escape');
  await expect(row.getByRole('textbox')).toHaveCount(0);
  await expect(row).toContainText('新的标题');
  expect((await fakeHost.control.calls()).filter(({ method }) => method === 'rename')).toHaveLength(
    1,
  );

  await row.click({ button: 'right', ...WITHOUT_SCROLLING });
  await page.getByRole('menuitem', { name: /重命名/ }).click(WITHOUT_SCROLLING);
  await page.keyboard.insertText('点别处也保存');
  await workbench.row(first, projectKeyOf(project)).click(WITHOUT_SCROLLING);
  await expect(row.getByRole('textbox')).toHaveCount(0);
  await expect(workbench.row(second, key)).toContainText('点别处也保存');
});

test('归档：悬停点「归档」，这一行从两棵树里消失、树底出「撤销」，点了回来；不点的话 6 秒后自己消失', async ({
  page,
}) => {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const first = await workbench.openTree();
  const second = await workbench.openTree();
  const path = await makeFolder(fakeHost, 'archive');
  const project = await workbench.addProject(first, path);
  await workbench.addProject(second, path);
  const agent = await putConversation(fakeHost, project, { title: '做完的对话' });
  const other = await putConversation(fakeHost, project, { title: '另一个', minutesAgo: 5 });
  const key = conversationKeyOf(project.hostId, agent.id);
  const row = workbench.row(first, key);
  await row.hover(WITHOUT_SCROLLING);
  await row.getByRole('button', { name: '归档' }).click(WITHOUT_SCROLLING);
  for (const tree of [first, second]) {
    await expect(workbench.row(tree, key)).toHaveCount(0);
  }
  const undoBar = first.card.getByRole('status').filter({ hasText: '已归档「做完的对话」' });
  await expect(undoBar).toBeVisible();
  await undoBar.getByRole('button', { name: '撤销' }).click(WITHOUT_SCROLLING);
  for (const tree of [first, second]) {
    await expect(workbench.row(tree, key)).toContainText('做完的对话');
  }
  await expect(undoBar).toHaveCount(0);

  const otherRow = workbench.row(first, conversationKeyOf(project.hostId, other.id));
  await otherRow.hover(WITHOUT_SCROLLING);
  await otherRow.getByRole('button', { name: '归档' }).click(WITHOUT_SCROLLING);
  const otherUndo = first.card.getByRole('status').filter({ hasText: '已归档「另一个」' });
  await expect(otherUndo).toBeVisible();
  await expect(otherUndo).toHaveCount(0, { timeout: 10_000 });
  await expect(otherRow).toHaveCount(0);
});

test('归档在跑的：⌘⌫ 先问「停止并归档？」，Esc 不归档；确认才归档', async ({ page }) => {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const tree = await workbench.openTree();
  const project = await workbench.addProject(tree, await makeFolder(fakeHost, 'archive-running'));
  const agent = await putConversation(fakeHost, project, { title: '还在跑', status: 'running' });
  const row = workbench.row(tree, conversationKeyOf(project.hostId, agent.id));
  await workbench.focusWithoutScrolling(workbench.row(tree, projectKeyOf(project)));
  await page.keyboard.press('ArrowDown');
  await expect(row).toBeFocused();
  await page.keyboard.press('Meta+Backspace');
  const confirm = tree.card.getByRole('alertdialog');
  await expect(confirm).toContainText('「还在跑」还在跑，停止并归档？');
  await expect(confirm.getByRole('button', { name: '停止并归档' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(confirm).toHaveCount(0);
  await expect(row).toBeVisible();
  await row.click({ button: 'right', ...WITHOUT_SCROLLING });
  await page.getByRole('menuitem', { name: /停止并归档…/ }).click(WITHOUT_SCROLLING);
  await confirm.getByRole('button', { name: '停止并归档' }).click(WITHOUT_SCROLLING);
  await expect(row).toHaveCount(0);
  expect(
    (await fakeHost.control.calls()).filter(
      ({ method, input }) => method === 'archive' && JSON.stringify(input).includes(agent.id),
    ),
  ).toHaveLength(1);
});

const HOURS_PER_DAY = 24;
// 树上的「现在」一分钟才走一次，归档时间离整点、整天远一点，免得显示差一档
const HALF = 0.5;

test('已归档视图：顶上「已归档」按钮写着个数，点进去按项目分组、新归档的在上、写「多久前归档」；一次列 12 个，「加载更多」列其余的；‹ 回到列表', async ({
  page,
}) => {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const tree = await workbench.openTree();
  const app = await workbench.addProject(tree, await makeFolder(fakeHost, 'archived-app'));
  const docs = await workbench.addProject(tree, await makeFolder(fakeHost, 'archived-docs'));
  await putConversation(fakeHost, app, { title: '还在做的' });
  for (let index = 1; index <= 11; index += 1) {
    await putConversation(fakeHost, app, {
      title: `应用 ${index}`,
      archivedAt: hoursAgo(index + HALF),
    });
  }
  await putConversation(fakeHost, docs, {
    title: '文档新',
    archivedAt: hoursAgo((3 + HALF) * HOURS_PER_DAY),
  });
  await putConversation(fakeHost, docs, {
    title: '文档旧',
    archivedAt: hoursAgo((4 + HALF) * HOURS_PER_DAY),
  });
  const entry = tree.card.getByRole('button', { name: '已归档（13）' });
  await expect(entry).toHaveText('13');
  await expect(tree.card.locator('[data-kind="conversation"]')).toHaveText([/还在做的/]);
  await expect(tree.card.locator('[data-kind="archivedEntry"]')).toHaveCount(0);
  await entry.click(WITHOUT_SCROLLING);
  const back = tree.card.getByRole('button', { name: '已归档 13 个' });
  await expect(back).toBeVisible();
  await expect(tree.card.locator('[data-kind="archivedGroup"]')).toHaveText([
    basename(app.path),
    basename(docs.path),
  ]);
  const archivedRows = tree.card.locator('[data-kind="archived"]');
  await expect(archivedRows).toHaveCount(12);
  await expect(archivedRows.first()).toContainText('应用 1');
  await expect(archivedRows.first()).toContainText('1 小时前归档');
  await expect(archivedRows.last()).toContainText('文档新');
  await expect(archivedRows.last()).toContainText('3 天前归档');
  const loadMore = tree.card.locator('[data-kind="loadMore"]');
  await expect(loadMore).toHaveText('加载更多（还有 1 个）');
  await tree.body.evaluate((body) => {
    body.scrollTop = body.scrollHeight;
  });
  await loadMore.click(WITHOUT_SCROLLING);
  await expect(archivedRows).toHaveCount(13);
  await expect(archivedRows.last()).toContainText('文档旧');
  await expect(loadMore).toHaveCount(0);
  await back.click(WITHOUT_SCROLLING);
  await expect(entry).toBeVisible();
  await expect(tree.card.locator('[data-kind="conversation"]')).toHaveText([/还在做的/]);
});

test('在已归档视图里恢复：悬停点「恢复」、⇧F10 再按 U 都行，恢复的回到列表原来的位置；点一行在 agent对话框里打开它；Esc 回到列表', async ({
  page,
}) => {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const tree = await workbench.openTree();
  const project = await workbench.addProject(tree, await makeFolder(fakeHost, 'restore'));
  await putConversation(fakeHost, project, { title: '一直在的', minutesAgo: 45 });
  const first = await putConversation(fakeHost, project, {
    title: '先恢复的',
    minutesAgo: 30,
    archivedAt: hoursAgo(1),
  });
  const second = await putConversation(fakeHost, project, {
    title: '后恢复的',
    minutesAgo: 60,
    archivedAt: hoursAgo(2),
  });
  await tree.card.getByRole('button', { name: '已归档（2）' }).click(WITHOUT_SCROLLING);
  const firstRow = workbench.row(tree, conversationKeyOf(project.hostId, first.id));
  const secondRow = workbench.row(tree, conversationKeyOf(project.hostId, second.id));
  await secondRow.click(WITHOUT_SCROLLING);
  await expect
    .poll(async () => (await workbench.chatTabs()).map((tab) => tab.params))
    .toEqual([{ hostId: project.hostId, agentId: second.id }]);
  const [opened] = await workbench.chatTabs();
  await expect(workbench.card(opened?.cardId ?? '')).toContainText('已归档，只能看');

  await firstRow.hover(WITHOUT_SCROLLING);
  await firstRow.getByRole('button', { name: '恢复' }).click(WITHOUT_SCROLLING);
  await expect(firstRow).toHaveCount(0);
  await expect(tree.card.getByRole('button', { name: '已归档 1 个' })).toBeVisible();
  await workbench.focusWithoutScrolling(secondRow);
  await page.keyboard.press('Shift+F10');
  await expect(page.getByRole('menu').getByRole('menuitem')).toHaveText([
    /只读打开/,
    /恢复到原位置/,
  ]);
  await page.keyboard.press('u');
  await expect(secondRow).toHaveCount(0);
  await expect(tree.card.getByText('没有归档的对话')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(tree.card.locator('[data-kind="conversation"]')).toHaveText([
    /先恢复的/,
    /一直在的/,
    /后恢复的/,
  ]);
  await expect(tree.card.getByRole('button', { name: /^已归档（/ })).toHaveCount(0);
  const unarchived = (await fakeHost.control.calls())
    .filter(({ method }) => method === 'unarchive')
    .map(({ input }) => JSON.stringify(input));
  expect(unarchived.filter((input) => input.includes(first.id))).toHaveLength(1);
  expect(unarchived.filter((input) => input.includes(second.id))).toHaveLength(1);
});

test('右键项目「查看已归档（N）」只看这个项目，顶上「只看 xx ×」，点 × 看全部；没有归档的地方没有这一项；在不在已归档视图、只看哪一处，刷新后照旧', async ({
  page,
}) => {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const tree = await workbench.openTree();
  const app = await workbench.addProject(tree, await makeFolder(fakeHost, 'scope-app'));
  const docs = await workbench.addProject(tree, await makeFolder(fakeHost, 'scope-docs'));
  await putConversation(fakeHost, app, { title: '应用归档', archivedAt: hoursAgo(1) });
  await putConversation(fakeHost, docs, { title: '文档归档', archivedAt: hoursAgo(2) });
  await workbench.row(tree, 'section/chats').click({ button: 'right', ...WITHOUT_SCROLLING });
  await expect(page.getByRole('menuitem', { name: /新建对话/ })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: /查看已归档/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await workbench.row(tree, projectKeyOf(docs)).click({ button: 'right', ...WITHOUT_SCROLLING });
  await page.getByRole('menuitem', { name: /查看已归档（1）/ }).click(WITHOUT_SCROLLING);
  const archivedRows = tree.card.locator('[data-kind="archived"]');
  const scopeChip = tree.card.getByText(`只看 ${basename(docs.path)}`);
  await expect(scopeChip).toBeVisible();
  await expect(archivedRows).toHaveText([/文档归档/]);

  await workbench.flushStorage();
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await workbench.connect(fakeHost);
  await expect(scopeChip).toBeVisible();
  await expect(archivedRows).toHaveText([/文档归档/]);

  await tree.card.getByRole('button', { name: '看全部' }).click(WITHOUT_SCROLLING);
  await expect(scopeChip).toHaveCount(0);
  await expect(archivedRows).toHaveText([/应用归档/, /文档归档/]);
  await tree.card.getByRole('button', { name: '已归档 2 个' }).click(WITHOUT_SCROLLING);
  await expect(tree.card.getByRole('button', { name: '已归档（2）' })).toBeVisible();
});

test('悬停按钮：对话是「归档」「⋯」，在跑的只有「⋯」，置顶了是「取消置顶」「⋯」；「项目」标题是「添加项目」「⋯」；点「⋯」出这一行的菜单、描一圈线', async ({
  page,
}) => {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const tree = await workbench.openTree();
  const project = await workbench.addProject(tree, await makeFolder(fakeHost, 'hover'));
  const idle = await putConversation(fakeHost, project, { title: '空闲的' });
  const running = await putConversation(fakeHost, project, {
    title: '在跑的',
    status: 'running',
    minutesAgo: 2,
  });
  const idleRow = workbench.row(tree, conversationKeyOf(project.hostId, idle.id));
  const runningRow = workbench.row(tree, conversationKeyOf(project.hostId, running.id));
  const labelsOf = (row: typeof idleRow) =>
    row
      .getByRole('button')
      .evaluateAll((buttons) => buttons.map((button) => button.getAttribute('title')));
  await idleRow.hover(WITHOUT_SCROLLING);
  await expect.poll(() => labelsOf(idleRow)).toEqual(['归档', '更多']);
  await runningRow.hover(WITHOUT_SCROLLING);
  await expect.poll(() => labelsOf(runningRow)).toEqual(['更多']);
  const projectsSection = workbench.row(tree, 'section/projects');
  await projectsSection.hover(WITHOUT_SCROLLING);
  await expect.poll(() => labelsOf(projectsSection)).toEqual(['添加项目', '更多']);

  await idleRow.hover(WITHOUT_SCROLLING);
  await idleRow.getByRole('button', { name: '更多' }).click(WITHOUT_SCROLLING);
  await expect(idleRow).toHaveAttribute('data-menu-target', 'true');
  await page.getByRole('menuitem', { name: /^置顶/ }).click(WITHOUT_SCROLLING);
  await idleRow.hover(WITHOUT_SCROLLING);
  await expect.poll(() => labelsOf(idleRow)).toEqual(['取消置顶', '更多']);
  await idleRow.getByRole('button', { name: '取消置顶' }).click(WITHOUT_SCROLLING);
  await expect(workbench.row(tree, 'section/pinned')).toHaveCount(0);
});

test('置顶：挪进最上面的「置顶」一组、不在项目里再列，刷新后还在；「置顶」标题右键「全部取消置顶」回到原处', async ({
  page,
}) => {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const tree = await workbench.openTree();
  const project = await workbench.addProject(tree, await makeFolder(fakeHost, 'pin'));
  const pinned = await putConversation(fakeHost, project, { title: '要置顶的' });
  await putConversation(fakeHost, project, { title: '留在项目里的', minutesAgo: 3 });
  const pinnedKey = conversationKeyOf(project.hostId, pinned.id);
  const rowKeys = () =>
    tree.card
      .locator('[data-row-key]')
      .evaluateAll((rows) => rows.map((row) => row.getAttribute('data-row-key')));
  await workbench.row(tree, pinnedKey).click({ button: 'right', ...WITHOUT_SCROLLING });
  await page.getByRole('menuitem', { name: /^置顶/ }).click(WITHOUT_SCROLLING);
  const pinnedOrder = ['section/pinned', pinnedKey, 'section/projects', projectKeyOf(project)];
  await expect.poll(async () => (await rowKeys()).slice(0, 4)).toEqual(pinnedOrder);
  await expect(workbench.row(tree, projectKeyOf(project))).toContainText('1');

  await workbench.flushStorage();
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await workbench.connect(fakeHost);
  await expect.poll(async () => (await rowKeys()).slice(0, 4)).toEqual(pinnedOrder);

  await workbench.row(tree, 'section/pinned').click({ button: 'right', ...WITHOUT_SCROLLING });
  await expect(page.getByRole('menu').getByRole('menuitem')).toHaveText([/全部取消置顶/]);
  await page.getByRole('menuitem', { name: /全部取消置顶/ }).click(WITHOUT_SCROLLING);
  await expect(workbench.row(tree, 'section/pinned')).toHaveCount(0);
  await expect
    .poll(async () => (await rowKeys()).slice(0, 3))
    .toEqual(['section/projects', projectKeyOf(project), pinnedKey]);
});

test('标为未读：看过的右键「标为未读」出蓝点，同一处换成「标为已读」，点了蓝点又没了；在跑的没有这一项（需求 0159）', async ({
  page,
}) => {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const tree = await workbench.openTree();
  const project = await workbench.addProject(tree, await makeFolder(fakeHost, 'unread'));
  const seen = await putConversation(fakeHost, project, { title: '看过的' });
  const running = await putConversation(fakeHost, project, { title: '在跑的', status: 'running' });
  const rowOf = (agentId: string) =>
    workbench.row(tree, conversationKeyOf(project.hostId, agentId));
  await expect(stateMarkOf(rowOf(seen.id))).toHaveCount(0);
  await rowOf(seen.id).click({ button: 'right', ...WITHOUT_SCROLLING });
  await page.getByRole('menuitem', { name: /^标为未读/ }).click(WITHOUT_SCROLLING);
  await expect(stateMarkOf(rowOf(seen.id))).toHaveAttribute('data-state', 'unseen');
  const marked = (await fakeHost.control.calls()).filter(({ method }) => method === 'markUnread');
  expect(marked.map(({ input }) => JSON.stringify(input))).toEqual([
    expect.stringContaining(seen.id),
  ]);

  await rowOf(seen.id).click({ button: 'right', ...WITHOUT_SCROLLING });
  await expect(page.getByRole('menuitem', { name: /^标为未读/ })).toHaveCount(0);
  await page.getByRole('menuitem', { name: /^标为已读/ }).click(WITHOUT_SCROLLING);
  await expect(stateMarkOf(rowOf(seen.id))).toHaveCount(0);

  await rowOf(running.id).click({ button: 'right', ...WITHOUT_SCROLLING });
  await expect(page.getByRole('menuitem', { name: /^停止这一轮回复/ })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: /^标为(未|已)读/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
});

test('导出为 Markdown（需求 0160）：右键「导出为 Markdown 文件…」选目录，写成「标题.md」，再导一次换成「标题 2.md」；顶上说写在哪', async ({
  page,
}) => {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const tree = await workbench.openTree();
  const project = await workbench.addProject(tree, await makeFolder(fakeHost, 'export'));
  const agent = await putConversation(fakeHost, project, { title: '导出 这段/对话' });
  const outbox = await makeFolder(fakeHost, 'outbox');
  const row = workbench.row(tree, conversationKeyOf(project.hostId, agent.id));
  const exportOnce = async (): Promise<void> => {
    await row.click({ button: 'right', ...WITHOUT_SCROLLING });
    await page.getByRole('menuitem', { name: /^导出为 Markdown 文件…/ }).click(WITHOUT_SCROLLING);
    await expect.poll(async () => (await pickerState(page)) !== undefined).toBe(true);
    await dispatchPicker(page, 'enter', { path: outbox });
    await expect.poll(async () => (await pickerState(page))?.listing.status).toBe('complete');
    await dispatchPicker(page, 'confirm', {});
    await expect.poll(() => pickerState(page)).toBeUndefined();
  };
  await exportOnce();
  await expect(tree.card.getByRole('alert')).toContainText('已导出到');
  await expect(tree.card.getByRole('alert')).toContainText('导出 这段 对话.md');
  await exportOnce();
  await expect(tree.card.getByRole('alert')).toContainText('导出 这段 对话 2.md');
  expect((await readdir(outbox)).toSorted()).toEqual(['导出 这段 对话 2.md', '导出 这段 对话.md']);
  const text = await readFile(join(outbox, '导出 这段 对话.md'), 'utf8');
  expect(text).toContain('# 导出 这段/对话');
  expect(text).toContain(agent.id);
});

test('标为已读：跑完没看的右键「标为已读」，蓝点消失；项目右键「这个目录全部标为已读」，里面没看的都标上', async ({
  page,
}) => {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const tree = await workbench.openTree();
  const project = await workbench.addProject(tree, await makeFolder(fakeHost, 'read'));
  const unseen = { requiresAttention: true, attentionReason: 'finished' } as const;
  const first = await putConversation(fakeHost, project, { title: '第一个', ...unseen });
  const second = await putConversation(fakeHost, project, { title: '第二个', ...unseen });
  const third = await putConversation(fakeHost, project, { title: '第三个', ...unseen });
  const rowOf = (agentId: string) =>
    workbench.row(tree, conversationKeyOf(project.hostId, agentId));
  await expect(stateMarkOf(rowOf(first.id))).toHaveAttribute('data-state', 'unseen');
  await rowOf(first.id).click({ button: 'right', ...WITHOUT_SCROLLING });
  await page.getByRole('menuitem', { name: /^标为已读/ }).click(WITHOUT_SCROLLING);
  await expect(stateMarkOf(rowOf(first.id))).toHaveCount(0);
  await expect(stateMarkOf(rowOf(second.id))).toHaveAttribute('data-state', 'unseen');

  await workbench.row(tree, projectKeyOf(project)).click({ button: 'right', ...WITHOUT_SCROLLING });
  await page.getByRole('menuitem', { name: /这个目录全部标为已读/ }).click(WITHOUT_SCROLLING);
  for (const agentId of [second.id, third.id]) {
    await expect(stateMarkOf(rowOf(agentId))).toHaveCount(0);
  }
  const cleared = (await fakeHost.control.calls())
    .filter(({ method }) => method === 'clearAttention')
    .map(({ input }) => JSON.stringify(input));
  for (const agentId of [first.id, second.id, third.id]) {
    expect(cleared.filter((input) => input.includes(agentId))).toHaveLength(1);
  }
});

test('拷贝 ›：子菜单是对话标题、对话 ID、目录路径，右边写着要拷的值；选「对话 ID」经模型拷进剪贴板（需求 0123）', async ({
  page,
  browserName,
}) => {
  await installClipboardProbe(page);
  const workbench = await TreePage.openConnected(page, fakeHost);
  const tree = await workbench.openTree();
  const project = await workbench.addProject(tree, await makeFolder(fakeHost, 'copy'));
  const agent = await putConversation(fakeHost, project, { title: '要拷的' });
  const row = workbench.row(tree, conversationKeyOf(project.hostId, agent.id));
  await row.click({ button: 'right', ...WITHOUT_SCROLLING });
  await page.keyboard.press('c');
  const submenu = page.getByRole('menu').last();
  await expect(submenu.getByRole('menuitem')).toHaveText([
    /^对话标题.*要拷的/,
    /^对话 ID/,
    /^目录路径/,
  ]);
  // 值原样交给菜单，放不下时由菜单自己省略（需求 0086）
  await expect(submenu.getByRole('menuitem', { name: /对话 ID/ })).toContainText(agent.id);
  const [added] = await workbench.projects(tree);
  await expect(submenu.getByRole('menuitem', { name: /目录路径/ })).toContainText(
    added?.path ?? project.path,
  );
  if (browserName === 'chromium') {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  }
  await page.keyboard.press('i');
  await expect(page.getByRole('menu')).toHaveCount(0);
  // 原生 writeText 写进的就是对话 ID，写的时候这次按键的激活还在（命令的第一个 await 就是它）
  const probe = page.locator('body');
  await expect(probe).toHaveAttribute('data-clipboard-written', agent.id);
  await expect(probe).toHaveAttribute('data-clipboard-active', 'true');
  await expect(tree.card.getByRole('alert')).toHaveCount(0);
  // 只有 Chromium 能在测试里给读剪贴板的权限；WebKit 只看没出「没能拷到剪贴板」
  if (browserName === 'chromium') {
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(agent.id);
  }
});

test('拷贝 ›：CLI 给了会话编号的多「Claude 会话 ID」「恢复命令」，右边写着值；选「恢复命令」拷进剪贴板（需求 0161）', async ({
  page,
  browserName,
}) => {
  await installClipboardProbe(page);
  const workbench = await TreePage.openConnected(page, fakeHost);
  const tree = await workbench.openTree();
  const project = await workbench.addProject(tree, await makeFolder(fakeHost, 'resume'));
  const cliSession = { id: 'cli-session-e2e', resumeCommand: 'claude --resume cli-session-e2e' };
  const agent = await putConversation(fakeHost, project, {
    title: '接着聊',
    provider: 'claude',
    cliSession,
  });
  const row = workbench.row(tree, conversationKeyOf(project.hostId, agent.id));
  await row.click({ button: 'right', ...WITHOUT_SCROLLING });
  await page.keyboard.press('c');
  const submenu = page.getByRole('menu').last();
  await expect(submenu.getByRole('menuitem')).toHaveText([
    /^对话标题/,
    /^对话 ID/,
    /^Claude 会话 ID.*cli-session-e2e/,
    /^恢复命令.*claude --resume cli-session-e2e/,
    /^目录路径/,
  ]);
  if (browserName === 'chromium') {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  }
  await page.keyboard.press('r');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(page.locator('body')).toHaveAttribute(
    'data-clipboard-written',
    cliSession.resumeCommand,
  );
});

test('项目的「拷贝路径」经模型写进项目路径；浏览器不让写时树顶上说清是被拒绝了，点「知道了」关掉（需求 0123）', async ({
  page,
  context,
  browserName,
}) => {
  await installClipboardProbe(page);
  if (browserName === 'chromium') {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  }
  const workbench = await TreePage.openConnected(page, fakeHost);
  const tree = await workbench.openTree();
  const project = await workbench.addProject(tree, await makeFolder(fakeHost, 'copy-path'));
  const projectRow = workbench.row(tree, projectKeyOf(project));
  const copyPath = async (): Promise<void> => {
    await projectRow.click({ button: 'right', ...WITHOUT_SCROLLING });
    await page.getByRole('menuitem', { name: /^拷贝路径/ }).click(WITHOUT_SCROLLING);
  };
  await copyPath();
  const probe = page.locator('body');
  await expect(probe).toHaveAttribute('data-clipboard-written', project.path);
  // 写剪贴板在这次可信点击的任务里、激活还在时
  await expect(probe).toHaveAttribute('data-clipboard-active', 'true');
  await expect(probe).toHaveAttribute('data-clipboard-trusted-task', 'true');
  if (browserName === 'chromium') {
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(project.path);
  }
  await expect(tree.card.getByRole('alert')).toHaveCount(0);

  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: () => Promise.reject(new DOMException('测试平台拒绝', 'NotAllowedError')),
      },
    });
  });
  await copyPath();
  const notice = tree.card.getByRole('alert');
  await expect(notice).toContainText('没能拷到剪贴板：浏览器不让写剪贴板');
  await notice.getByRole('button', { name: '知道了' }).click(WITHOUT_SCROLLING);
  await expect(notice).toHaveCount(0);
});

test('只读窗口里：点一行选中、收起展开、方向键走、搜索、拷贝都能用；新对话、加项目、打开对话、置顶被拒，报只读（需求 0123）', async ({
  page,
  browserName,
}) => {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const tree = await workbench.openTree();
  const project = await workbench.addProject(tree, await makeFolder(fakeHost, 'read-only'));
  const agent = await putConversation(fakeHost, project, { title: '只读里看的' });
  await workbench.flushStorage();
  // 同一张画布在第一个窗口编辑着，第二个窗口是只读的
  const other = new TreePage(await page.context().newPage());
  await installClipboardProbe(other.page);
  if (browserName === 'chromium') {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  }
  try {
    await other.open();
    await other.connect(fakeHost);
    const readOnlyTree = { ...tree, card: other.card(tree.cardId) };
    const projectRow = other.row(readOnlyTree, projectKeyOf(project));
    const conversationKey = conversationKeyOf(project.hostId, agent.id);
    const conversationRow = other.row(readOnlyTree, conversationKey);
    await expect(conversationRow).toBeVisible();

    await projectRow.click(WITHOUT_SCROLLING);
    await expect(projectRow).toHaveAttribute('aria-selected', 'true');
    await expect(projectRow).toHaveAttribute('aria-expanded', 'false');
    await expect(conversationRow).toHaveCount(0);
    await other.page.keyboard.press('ArrowRight');
    await expect(projectRow).toHaveAttribute('aria-expanded', 'true');
    await other.page.keyboard.press('ArrowDown');
    await expect(conversationRow).toHaveAttribute('aria-selected', 'true');
    await other.page.keyboard.press('Meta+F');
    const box = readOnlyTree.card.getByRole('searchbox');
    await expect(box).toBeFocused();
    await other.page.keyboard.type('只读');
    await expect(readOnlyTree.card.getByRole('option')).toHaveText([/只读里看的/]);
    await other.page.keyboard.press('Escape');
    await other.page.keyboard.press('Escape');
    await expect(box).toHaveCount(0);
    // 拷贝只写系统剪贴板（read），只读窗口里照样拷得进去
    await projectRow.click({ button: 'right', ...WITHOUT_SCROLLING });
    await other.page.getByRole('menuitem', { name: /^拷贝路径/ }).click(WITHOUT_SCROLLING);
    await expect(other.page.locator('body')).toHaveAttribute(
      'data-clipboard-written',
      project.path,
    );
    await expect(readOnlyTree.card.getByRole('alert')).toHaveCount(0);

    const ref = { hostId: project.hostId, agentId: agent.id };
    const rejected = [
      other.dispatchTab(tree.tabId, 'newConversation', {}),
      other.dispatchTab(tree.tabId, 'addProject', { path: project.path }),
      other.dispatchTab(tree.tabId, 'openConversation', ref),
      other.dispatchTab(tree.tabId, 'setPinned', { ...ref, isPinned: true }),
    ];
    for (const attempt of rejected) {
      await expect(attempt).rejects.toThrow(/只读/);
    }
    expect(await other.chatTabs()).toEqual([]);
  } finally {
    await other.page.close();
  }
});

test('分叉成新对话…：在 agent对话框里开出带着这段历史的新草稿，在同一个目录', async ({ page }) => {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const tree = await workbench.openTree();
  const project = await workbench.addProject(tree, await makeFolder(fakeHost, 'fork'));
  const agent = await putConversation(fakeHost, project, { title: '要分叉的' });
  await workbench
    .row(tree, conversationKeyOf(project.hostId, agent.id))
    .click({ button: 'right', ...WITHOUT_SCROLLING });
  await page.getByRole('menuitem', { name: /分叉成新对话/ }).click(WITHOUT_SCROLLING);
  await expect.poll(async () => (await workbench.chatTabs()).length).toBe(1);
  const [draftTab] = await workbench.chatTabs();
  await expect
    .poll(() => workbench.draftWorkspaceOf(draftTab?.tabId ?? ''))
    .toBe(project.workspaceId);
  expect(await fakeHost.control.calls()).toContainEqual({
    service: 'agents',
    method: 'forkContext',
    input: { agentId: agent.id },
  });
});

test('页签菜单中间那段：新对话、在 agent对话树里搜索、添加项目…；有项目时多全部展开、全部收起，有归档的多查看已归档', async ({
  page,
}) => {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const tree = await workbench.openTree();
  const ownItems = [
    '新对话',
    '在 agent对话树里搜索',
    '添加项目…',
    '全部展开',
    '全部收起',
    '查看已归档',
  ];
  const shownOwnItems = async () => {
    const grab = await workbench.grabPoint(tree.cardId);
    await workbench.mouse.click(grab.x, grab.y, { button: 'right' });
    const items = await page.getByRole('menu').getByRole('menuitem').allTextContents();
    await page.keyboard.press('Escape');
    return ownItems.filter((item) => items.some((text) => text.startsWith(item)));
  };
  expect(await shownOwnItems()).toEqual(['新对话', '在 agent对话树里搜索', '添加项目…']);
  const project = await workbench.addProject(tree, await makeFolder(fakeHost, 'tab-menu'));
  await putConversation(fakeHost, project, { title: '归档的', archivedAt: hoursAgo(1) });
  await expect(tree.card.getByRole('button', { name: '已归档（1）' })).toBeVisible();
  expect(await shownOwnItems()).toEqual(ownItems);
  const grab = await workbench.grabPoint(tree.cardId);
  await workbench.mouse.click(grab.x, grab.y, { button: 'right' });
  await page.getByRole('menuitem', { name: /在 agent对话树里搜索/ }).click(WITHOUT_SCROLLING);
  await expect(tree.card.getByRole('searchbox')).toBeFocused();
});

test('选择：右键「选择」进选择模式、这一行选上；点一下加上或去掉，⇧ 点连选；选择模式里没有悬停按钮和右键菜单；Esc 退出（需求 0088）', async ({
  page,
}) => {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const tree = await workbench.openTree();
  const project = await workbench.addProject(tree, await makeFolder(fakeHost, 'select'));
  const titles = ['一', '二', '三', '四'];
  const agents: Awaited<ReturnType<typeof putConversation>>[] = [];
  for (const [index, title] of titles.entries()) {
    agents.push(await putConversation(fakeHost, project, { title, minutesAgo: index + 1 }));
  }
  const rowOf = (index: number) =>
    workbench.row(tree, conversationKeyOf(project.hostId, agents[index]?.id ?? ''));
  const checkedTitles = () => tree.card.locator('[data-checked="true"]').allTextContents();
  await rowOf(0).click({ button: 'right', ...WITHOUT_SCROLLING });
  await page.getByRole('menuitem', { name: /^选择/ }).click(WITHOUT_SCROLLING);
  const bar = tree.card.getByRole('toolbar', { name: '选择' });
  await expect(bar).toContainText('已选 1 项');
  await expect(rowOf(0)).toHaveAttribute('data-checked', 'true');

  await rowOf(2).click(WITHOUT_SCROLLING);
  await expect(bar).toContainText('已选 2 项');
  await rowOf(2).click(WITHOUT_SCROLLING);
  await expect(bar).toContainText('已选 1 项');
  await rowOf(3).click({ modifiers: ['Shift'], ...WITHOUT_SCROLLING });
  await expect(bar).toContainText('已选 3 项');
  expect(await checkedTitles()).toEqual([
    expect.stringContaining('一'),
    expect.stringContaining('三'),
    expect.stringContaining('四'),
  ]);
  expect(await workbench.chatTabs()).toEqual([]);

  await rowOf(1).hover(WITHOUT_SCROLLING);
  await expect(rowOf(1).getByRole('button')).toHaveCount(0);
  await rowOf(1).click({ button: 'right', ...WITHOUT_SCROLLING });
  await expect(page.getByRole('menu')).toHaveCount(0);

  await page.keyboard.press('Escape');
  await expect(bar).toHaveCount(0);
  await expect(tree.card.locator('[data-checked="true"]')).toHaveCount(0);
});

test('选择后归档：「归档」归档选上的、退出选择模式，底部「已归档 N 个对话」撤销都回来；有在跑的 ⌘⌫ 先问，取消回到选择模式（需求 0088）', async ({
  page,
}) => {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const tree = await workbench.openTree();
  const project = await workbench.addProject(tree, await makeFolder(fakeHost, 'select-archive'));
  const first = await putConversation(fakeHost, project, { title: '第一', minutesAgo: 1 });
  const second = await putConversation(fakeHost, project, { title: '第二', minutesAgo: 2 });
  const running = await putConversation(fakeHost, project, {
    title: '在跑',
    minutesAgo: 3,
    status: 'running',
  });
  const rowOf = (agentId: string) =>
    workbench.row(tree, conversationKeyOf(project.hostId, agentId));
  const bar = tree.card.getByRole('toolbar', { name: '选择' });

  await rowOf(first.id).click({ modifiers: ['Shift'], ...WITHOUT_SCROLLING });
  await rowOf(second.id).click(WITHOUT_SCROLLING);
  await expect(bar).toContainText('已选 2 项');
  await bar.getByRole('button', { name: '归档' }).click(WITHOUT_SCROLLING);
  await expect(rowOf(first.id)).toHaveCount(0);
  await expect(rowOf(second.id)).toHaveCount(0);
  await expect(bar).toHaveCount(0);
  const undoBar = tree.card.getByRole('status').filter({ hasText: '已归档 2 个对话' });
  await undoBar.getByRole('button', { name: '撤销' }).click(WITHOUT_SCROLLING);
  await expect(rowOf(first.id)).toBeVisible();
  await expect(rowOf(second.id)).toBeVisible();

  await rowOf(running.id).click({ modifiers: ['Shift'], ...WITHOUT_SCROLLING });
  await rowOf(first.id).click(WITHOUT_SCROLLING);
  await page.keyboard.press('Meta+Backspace');
  const confirm = tree.card.getByRole('alertdialog');
  await expect(confirm).toContainText('选中的 2 个里有 1 个在跑，停止并归档？');
  await page.keyboard.press('Escape');
  await expect(confirm).toHaveCount(0);
  await expect(bar).toContainText('已选 2 项');
  await bar.getByRole('button', { name: '归档' }).click(WITHOUT_SCROLLING);
  await confirm.getByRole('button', { name: '停止并归档' }).click(WITHOUT_SCROLLING);
  await expect(rowOf(running.id)).toHaveCount(0);
  await expect(rowOf(first.id)).toHaveCount(0);
  await expect(rowOf(second.id)).toBeVisible();
});
