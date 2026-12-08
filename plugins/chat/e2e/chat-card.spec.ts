/**
 * agent对话框的端到端验收（需求 0038、0040、0049）：真实的 host 进程、真实引擎、本机的 claude，模型走脚本化的假接口。
 * Node 这边用无头客户端建好目录，页面里的 agent对话框发消息、看回复、批准、停止、改名、改模型、理排队、归档和恢复。
 */
import {
  agentsContract,
  workspacesContract,
  z,
  type Agent,
  type HostId,
  type Workspace,
} from '@openatelier/sdk';
import { startHeadlessClient, type HeadlessClient } from '@openatelier/testkit/headless';
import {
  createIsolatedEnvironment,
  startHostIn,
  waitUntil,
  type HostProcess,
  type IsolatedEnvironment,
} from '@openatelier/testkit/node';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';

const CHAT = 'openatelier.chat/chat';
const TREE = 'openatelier.agent-tree/tree';
const CARD_SIZE = { w: 14, h: 18 };
const TREE_SIZE = { w: 6, h: 18 };
const ENGINE_SERVICES = ['agents', 'workspaces'] as const;
const createdCardSchema = z.object({ cardId: z.string(), tabId: z.string() });
// 宫格里加的 agent对话框页签此刻显示哪个对话、记下了什么（需求 0127）
const gridChatStateSchema = z.object({
  key: z.object({ hostId: z.string(), agentId: z.string() }),
  gridConversation: z.object({ hostId: z.string(), agentId: z.string().nullable() }).nullable(),
});

let environment: IsolatedEnvironment;
let host: HostProcess;
let client: HeadlessClient;
let hostId: HostId;
let workspace: Workspace;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  environment = await createIsolatedEnvironment();
  host = await startHostIn(environment);
  client = startHeadlessClient({ endpoints: [{ address: host.url, credential: host.credential }] });
  hostId = await client.hosts.whenOnline(host.url);
  await waitUntil(async () => {
    const services = client.hosts.get(hostId)?.services ?? {};
    return ENGINE_SERVICES.every((name) => services[name]?.available ?? false) ? true : undefined;
  }, '对话服务可用');
  workspace = await client.hosts
    .proxy(workspacesContract)
    .call('open', { hostId, path: environment.projectDirectory });
});

test.afterAll(async () => {
  await client?.close();
  await host?.stop();
  await environment?.dispose();
});

/** 打开测试构建的页面，把这台 host 登记进去，等它连上。 */
async function openPage(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await page.evaluate((endpoint) => globalThis.openatelierTest?.hosts.add(endpoint), {
    address: host.url,
    credential: host.credential,
    isLocal: true,
  });
  await expect
    .poll(() => page.evaluate(() => globalThis.openatelierTest?.hosts.list()[0]?.state))
    .toBe('online');
}

/** 在画布上开一张 agent对话框，打开 `agentId` 这个对话。 */
async function openChat(page: Page, agentId: string): Promise<{ cardId: string; tabId: string }> {
  const created = await page.evaluate(
    (input) => globalThis.openatelierTest?.dispatchCanvas('createCard', input),
    {
      tab: { kind: 'content', component: CHAT, params: { hostId, agentId } },
      size: CARD_SIZE,
      at: { col: 0, row: 0 },
      viewCol: 0,
    },
  );
  return createdCardSchema.parse(created);
}

/** 页面记下的错误日志：外壳交给 `reveal` 的入参被拒时会记一条。测试钩子没挂上就报错，不当成「没有错误」。 */
async function pageErrors(page: Page): Promise<string[]> {
  const errors = await page.evaluate(() => globalThis.openatelierTest?.errors() ?? null);
  if (errors === null) {
    throw new Error('页面上没有测试钩子，读不到错误日志');
  }
  return errors;
}

/** 在 Node 这边建一个对话、发第一条，等它回完；返回对话 id。 */
async function startConversation(marker: string, replyText: string): Promise<string> {
  const reply = environment.fakeModel.script({
    whenUserSays: marker,
    reply: { kind: 'text', text: replyText },
  });
  const draft = client.conversations.createDraft({
    hostId,
    workspaceId: workspace.id,
    choice: { provider: 'claude' },
  });
  client.conversations.setDraft(draft.key, { text: `please ${marker}` });
  await client.conversations.send(draft.key, { activeTurnBehavior: 'steer' });
  await reply.taken;
  return draft.key.agentId;
}

// 端到端里不让 Playwright 为了聚焦、点击自己滚画布（docs/testing.md「测试纪律」）
const WITHOUT_SCROLLING = { scroll: 'none' } as const;
// 右键点在页签条右边这么多像素处：标题栏上的空白，不碰页签也不碰按钮
const GRAB_INSET = 8;

function chatInput(page: Page) {
  return page.getByRole('textbox', { name: /接着聊|也可以直接说/u });
}

/** 输入框里那个四段按钮的一段。 */
function modelSegment(page: Page, name: 'CLI' | '模型提供方' | '模型' | '强度'): Locator {
  return page.getByRole('group', { name: '模型和强度' }).getByTitle(name, { exact: true });
}

/** 不滚动地聚焦输入框。 */
async function focusInput(page: Page): Promise<void> {
  const input = chatInput(page);
  await expect(input).toBeEditable();
  await input.evaluate((element) => {
    if (element instanceof HTMLElement) {
      element.focus({ preventScroll: true });
    }
  });
}

/** 在 agent对话框的输入框里打字，按 `key` 发出去。 */
async function typeAndSend(page: Page, text: string, key = 'Enter'): Promise<void> {
  await focusInput(page);
  await page.keyboard.insertText(text);
  await page.keyboard.press(key);
}

/** 这个对话在后台现在的样子。 */
async function agentOnHost(agentId: string): Promise<Agent> {
  return client.hosts.proxy(agentsContract).call('get', { hostId, agentId });
}

async function boxOf(locator: Locator, what: string) {
  const box = await locator.boundingBox();
  if (box === null) {
    throw new Error(`拿不到${what}的位置`);
  }
  return box;
}

/** 在卡片标题栏上右键（页签条右边的空白，不碰页签和按钮），点菜单里的一项。 */
async function cardMenu(page: Page, cardId: string, item: string): Promise<void> {
  const strip = await boxOf(page.locator(`[data-tab-strip="${cardId}"]`), '页签条');
  const headerLocator = page.locator(`[data-card-header="${cardId}"]`);
  const header = await boxOf(headerLocator, '标题栏');
  await headerLocator.click({
    ...WITHOUT_SCROLLING,
    button: 'right',
    position: { x: strip.x + strip.width - header.x + GRAB_INSET, y: header.height / 2 },
  });
  await page.getByRole('menu').getByRole('menuitem', { name: item }).click(WITHOUT_SCROLLING);
}

test.use({ locale: 'zh-CN' });

test('新对话：在树上开，选一个树里没有的目录，发出第一条；输入框滑到底部，目录自动加进这棵树（需求 0049）', async ({
  page,
}) => {
  environment.fakeModel.script({
    whenUserSays: 'MARK_DRAFT',
    reply: { kind: 'text', text: 'the draft answer' },
  });
  await openPage(page);
  const created = await page.evaluate(
    (input) => globalThis.openatelierTest?.dispatchCanvas('createCard', input),
    {
      tab: { kind: 'content', component: TREE, params: {} },
      size: TREE_SIZE,
      at: { col: 0, row: 0 },
      viewCol: 0,
    },
  );
  const tree = page.locator(`[data-card-id="${createdCardSchema.parse(created).cardId}"]`);
  await tree.getByRole('button', { name: '新对话', exact: true }).first().click(WITHOUT_SCROLLING);
  await expect(page.getByRole('heading', { name: '要做点什么？' })).toBeVisible();
  const input = page.getByRole('textbox', { name: '说说要做什么' });
  // 焦点进输入框靠外壳交来的 reveal：入参被严格的 schema 收下了、没记错误（需求 0124）
  await expect(input).toBeFocused();
  expect(await pageErrors(page)).toEqual([]);
  const before = await boxOf(input, '输入框');
  await page
    .getByRole('group', { name: '在哪台电脑的哪个目录' })
    .getByTitle('目录')
    .click(WITHOUT_SCROLLING);
  await page
    .getByRole('dialog', { name: '在哪台电脑的哪个目录' })
    .getByRole('menuitemradio', { name: workspace.name })
    .click(WITHOUT_SCROLLING);
  await expect(tree.getByText(workspace.name)).toHaveCount(0);
  await expect(input).toBeFocused();
  // CLI 列表到了才能发
  await expect(modelSegment(page, '模型')).toBeVisible();
  await page.keyboard.insertText('please MARK_DRAFT');
  await page.keyboard.press('Enter');
  await expect(page.getByText('the draft answer')).toBeVisible();
  await expect(page.getByTitle('对话开始后不能换位置')).toContainText(workspace.name);
  await expect
    .poll(async () => (await boxOf(chatInput(page), '输入框')).y)
    .toBeGreaterThan(before.y);
  await expect(tree.getByText(workspace.name)).toBeVisible();
});

/** 在画布上开一张空白卡，在它的宫格里点「agent对话框」；返回卡和页签的 id。 */
async function addChatFromGrid(page: Page): Promise<{ cardId: string; tabId: string }> {
  const created = createdCardSchema.parse(
    await page.evaluate(
      (input) => globalThis.openatelierTest?.dispatchCanvas('createCard', input),
      {
        tab: { kind: 'blank' },
        size: CARD_SIZE,
        at: { col: 0, row: 0 },
        viewCol: 0,
      },
    ),
  );
  await page
    .locator(`[data-card-id="${created.cardId}"]`)
    .getByRole('group', { name: '选一种卡片' })
    .getByRole('button', { name: 'agent对话框', exact: true })
    .click(WITHOUT_SCROLLING);
  return created;
}

/** 宫格里加的 agent对话框页签此刻显示的对话和记下的对话。 */
async function gridChatState(page: Page, tabId: string) {
  const state = await page.evaluate((id) => globalThis.openatelierTest?.tab(id)?.state, tabId);
  return gridChatStateSchema.parse(state);
}

/** 等宫格里加的卡记下 `expected`，再把存储里还没写的马上写掉：刷新以后靠它认是哪个对话。 */
async function saveGridConversation(
  page: Page,
  tabId: string,
  expected: { hostId: string; agentId: string | null },
): Promise<void> {
  await expect
    .poll(async () => (await gridChatState(page, tabId)).gridConversation)
    .toEqual(expected);
  await page.evaluate(() => globalThis.openatelierTest?.storage.flush());
}

test('新页签宫格里加 agent对话框：空的新对话，本机、不放项目，焦点在输入框；选目录发出第一条建出对话，刷新以后还是它（需求 0127）', async ({
  page,
}) => {
  environment.fakeModel.script({
    whenUserSays: 'MARK_GRID',
    reply: { kind: 'text', text: 'the grid answer' },
  });
  await openPage(page);
  const { cardId, tabId } = await addChatFromGrid(page);
  await expect(page.getByRole('heading', { name: '要做点什么？' })).toBeVisible();
  const input = page.getByRole('textbox', { name: '说说要做什么' });
  await expect(input).toBeFocused();
  await expect(page.locator(`[data-tab-strip="${cardId}"]`)).toContainText('新对话');
  const place = page.getByRole('group', { name: '在哪台电脑的哪个目录' });
  await expect(place.getByTitle('电脑')).toContainText('本机');
  await expect(place.getByTitle('目录')).toContainText('不放项目');
  await place.getByTitle('目录').click(WITHOUT_SCROLLING);
  await page
    .getByRole('dialog', { name: '在哪台电脑的哪个目录' })
    .getByRole('menuitemradio', { name: workspace.name })
    .click(WITHOUT_SCROLLING);
  // CLI 列表到了才能发；CLI 和模型是上次用的，这里不用选
  await expect(modelSegment(page, '模型')).toBeVisible();
  await expect(input).toBeFocused();
  await page.keyboard.insertText('please MARK_GRID');
  await page.keyboard.press('Enter');
  await expect(page.getByText('the grid answer')).toBeVisible();
  const { key } = await gridChatState(page, tabId);
  expect(key.hostId).toBe(hostId);
  await expect.poll(async () => (await agentOnHost(key.agentId)).workspaceId).toBe(workspace.id);
  await saveGridConversation(page, tabId, key);

  await openPage(page);
  await expect(page.getByText('the grid answer')).toBeVisible();
  expect((await gridChatState(page, tabId)).key).toEqual(key);
  await expect(page.getByText('这个对话不在了')).toHaveCount(0);
  expect(await pageErrors(page)).toEqual([]);
});

test('宫格里加的 agent对话框没发就刷新：还是一个空的新对话，写过的字不留，不报错、不抢焦点（需求 0127）', async ({
  page,
}) => {
  await openPage(page);
  const { tabId } = await addChatFromGrid(page);
  const input = page.getByRole('textbox', { name: '说说要做什么' });
  await expect(input).toBeFocused();
  await page.keyboard.insertText('not sent yet');
  const before = await gridChatState(page, tabId);
  await saveGridConversation(page, tabId, { hostId, agentId: null });

  await openPage(page);
  await expect(page.getByRole('heading', { name: '要做点什么？' })).toBeVisible();
  await expect(input).toHaveValue('');
  await expect(input).not.toBeFocused();
  const after = await gridChatState(page, tabId);
  expect(after.key.hostId).toBe(hostId);
  expect(after.key.agentId).not.toBe(before.key.agentId);
  await expect(page.getByText('这个对话不在了')).toHaveCount(0);
  expect(await pageErrors(page)).toEqual([]);
});

test('已有对话：打开看到回复和每轮底下一行；选择器显示对话现在的 CLI、模型、强度、模式', async ({
  page,
}) => {
  const agentId = await startConversation('MARK_OPEN', 'the opening answer');
  await openPage(page);
  await openChat(page, agentId);
  await expect(page.getByText('the opening answer')).toBeVisible();
  await expect(page.getByRole('button', { name: '复制', exact: true }).last()).toBeVisible();
  await expect(page.getByText('对话从这里开始')).toBeVisible();
  await expect(modelSegment(page, 'CLI')).toContainText('Claude');
  await expect(modelSegment(page, '模型')).toContainText('Opus 5.5');
  await expect(modelSegment(page, '强度')).toBeEnabled();
  await expect(page.getByRole('button', { name: '模式' })).toBeEnabled();
});

test('在卡里发一条：自己的消息马上出现，回复在卡里一点点长出来', async ({ page }) => {
  const agentId = await startConversation('MARK_SEND_A', 'answer a');
  await openPage(page);
  await openChat(page, agentId);
  await expect(page.getByText('answer a')).toBeVisible();
  environment.fakeModel.script({
    whenUserSays: 'MARK_SEND_B',
    reply: { kind: 'text', text: 'the second answer streams in' },
  });
  await typeAndSend(page, 'now MARK_SEND_B');
  await expect(page.getByText('now MARK_SEND_B')).toBeVisible();
  await expect(page.getByText('the second answer streams in')).toBeVisible();
  await expect(chatInput(page)).toHaveValue('');
});

test('要批准时：输入框正上方一张权限卡写着命令；点「允许一次」，命令执行了，卡消失', async ({
  page,
}) => {
  const agentId = await startConversation('MARK_TOOL_A', 'ready');
  const target = join(environment.root, 'chat-card.txt');
  await openPage(page);
  await openChat(page, agentId);
  await expect(page.getByText('ready')).toBeVisible();
  environment.fakeModel.script({
    whenUserSays: 'MARK_TOOL_B',
    reply: { kind: 'tool-call', command: `echo card >> ${target}` },
  });
  await typeAndSend(page, 'run MARK_TOOL_B');
  const dock = page.getByTestId('chat-dock');
  await expect(dock).toContainText('要运行命令');
  await expect(dock).toContainText(`echo card >> ${target}`);
  await expect(page.getByText('等你在下面处理…')).toBeVisible();
  await expect(page.getByText('↩ 同意 · Esc 拒绝 · 打字发出 = 拒绝并说明')).toBeVisible();
  await dock.getByRole('button', { name: '允许一次' }).click(WITHOUT_SCROLLING);
  await expect(dock).toHaveCount(0);
  await expect.poll(() => readFile(target, 'utf8').catch(() => '')).toBe('card\n');
});

test('它问问题：一题一题答，数字选、↩ 往下，最后一题提交（需求 0053）', async ({ page }) => {
  const agentId = await startConversation('MARK_ASK_A', 'ask ready');
  await openPage(page);
  await openChat(page, agentId);
  await expect(page.getByText('ask ready')).toBeVisible();
  const questions = [
    {
      question: '滑动要多快？',
      header: '速度',
      options: [
        { label: '0.56 秒 (Recommended)', description: '稳' },
        { label: '0.35 秒', description: '利落' },
      ],
      multiSelect: false,
    },
    {
      question: '要不要补测试？',
      header: '测试',
      options: [
        { label: '要', description: '两条单测' },
        { label: '不要', description: '先不写' },
      ],
      multiSelect: false,
    },
  ];
  environment.fakeModel.script({
    whenUserSays: 'MARK_ASK_B',
    reply: { kind: 'tool-use', name: 'AskUserQuestion', input: { questions } },
  });
  await typeAndSend(page, 'ask me MARK_ASK_B');
  const dock = page.getByTestId('chat-dock');
  await expect(dock.getByText('滑动要多快？')).toBeVisible();
  await focusInput(page);
  // 卡刚出来的一小会儿不接键，这时按的数字进了输入框：删掉再按，按到它接了为止
  await expect(async () => {
    await page.keyboard.press('Backspace');
    await page.keyboard.press('2');
    await expect(dock.getByRole('button', { name: /0\.35 秒/u })).toHaveAttribute(
      'aria-pressed',
      'true',
      { timeout: 200 },
    );
  }).toPass();
  await page.keyboard.press('Enter');
  await expect(dock.getByText('要不要补测试？')).toBeVisible();
  await page.keyboard.press('1');
  await page.keyboard.press('Enter');
  await expect(dock).toHaveCount(0);
  // 时间线上留下问过什么、答了什么
  await page.getByRole('button', { name: /问了 2 个问题 · 已回答/u }).click(WITHOUT_SCROLLING);
  await expect(page.getByTestId('chat-timeline').getByText('0.35 秒')).toBeVisible();
});

test('运行中：发送键变成停止；⌃↩ 排到这一轮之后；Esc 停止，排队的挂起', async ({ page }) => {
  const agentId = await startConversation('MARK_RUN_A', 'idle now');
  await openPage(page);
  await openChat(page, agentId);
  await expect(page.getByText('idle now')).toBeVisible();
  const held = environment.fakeModel.script({
    whenUserSays: 'MARK_RUN_B',
    reply: { kind: 'text', text: 'a reply that never finishes' },
    isHeld: true,
  });
  await typeAndSend(page, 'start MARK_RUN_B');
  await held.taken;
  await expect(page.getByRole('button', { name: '停止' }).first()).toBeVisible();
  await expect(page.getByText('↩ 插话 · ⌃↩ 排队 · Esc 停止')).toBeVisible();
  await typeAndSend(page, 'queued after this turn', 'Control+Enter');
  await expect(page.getByText('排队的消息（1）· 这一轮跑完按顺序发')).toBeVisible();
  await focusInput(page);
  await page.keyboard.press('Escape');
  await expect(page.getByText('停止后暂停了，发一条消息就接着发')).toBeVisible();
  await expect(page.getByText('↩ 插话 · ⌃↩ 排队 · Esc 停止')).toHaveCount(0);
  held.release();
});

test('右键菜单：重命名改标题、重新加载不丢记录、归档后能恢复（需求 0040）', async ({ page }) => {
  const agentId = await startConversation('MARK_MENU', 'menu ready');
  await openPage(page);
  const { cardId } = await openChat(page, agentId);
  await expect(page.getByText('menu ready')).toBeVisible();
  await cardMenu(page, cardId, '重命名');
  const renameBox = page.getByRole('textbox', { name: '重命名' });
  await expect(renameBox).toBeFocused();
  await page.keyboard.insertText('登录页不闪了');
  await page.keyboard.press('Enter');
  await expect(renameBox).toHaveCount(0);
  await expect(page.locator(`[data-card-header="${cardId}"]`)).toContainText('登录页不闪了');
  await expect.poll(async () => (await agentOnHost(agentId)).title).toBe('登录页不闪了');
  await cardMenu(page, cardId, '重新加载');
  await expect(page.getByText('menu ready')).toBeVisible();
  await cardMenu(page, cardId, '归档');
  await expect(page.getByText('已归档，只能看')).toBeVisible();
  await expect(chatInput(page)).toHaveCount(0);
  await page.getByRole('button', { name: '恢复' }).click(WITHOUT_SCROLLING);
  await expect(page.getByText('已归档，只能看')).toHaveCount(0);
  await expect(chatInput(page)).toBeEditable();
  await expect.poll(async () => (await agentOnHost(agentId)).archivedAt).toBeNull();
});

test('对话里换模型、换模式：马上生效，后台跟着变（需求 0040）', async ({ page }) => {
  const agentId = await startConversation('MARK_CONFIG', 'config ready');
  await openPage(page);
  await openChat(page, agentId);
  await expect(page.getByText('config ready')).toBeVisible();
  const before = await agentOnHost(agentId);
  await modelSegment(page, '模型').click(WITHOUT_SCROLLING);
  await expect(page.getByText('选了马上生效，下一轮就用新的')).toBeVisible();
  await page
    .getByRole('group', { name: '模型', exact: true })
    .getByRole('menuitemradio', { checked: false })
    .first()
    .click(WITHOUT_SCROLLING);
  await expect.poll(async () => (await agentOnHost(agentId)).model).not.toBe(before.model);
  await page.getByRole('button', { name: '模式' }).click(WITHOUT_SCROLLING);
  await page
    .getByRole('dialog', { name: '模式' })
    .getByRole('menuitemradio', { checked: false })
    .first()
    .click(WITHOUT_SCROLLING);
  await expect
    .poll(async () => (await agentOnHost(agentId)).currentModeId)
    .not.toBe(before.currentModeId);
});

test('排队的消息：「编辑」撤回来放进输入框，「立即发」插进这一轮（需求 0040）', async ({
  page,
}) => {
  const agentId = await startConversation('MARK_QUEUE_A', 'queue ready');
  await openPage(page);
  await openChat(page, agentId);
  await expect(page.getByText('queue ready')).toBeVisible();
  const held = environment.fakeModel.script({
    whenUserSays: 'MARK_QUEUE_B',
    reply: { kind: 'text', text: 'a turn that waits' },
    isHeld: true,
  });
  await typeAndSend(page, 'start MARK_QUEUE_B');
  await held.taken;
  // 模型收到请求时，页面上的对话可能还没变成「在跑」，这时按 ⌃↩ 是直接发；等卡上出了「停止」再排
  await expect(page.getByRole('button', { name: /停止/u }).first()).toBeVisible();
  await typeAndSend(page, 'the edited one', 'Control+Enter');
  await typeAndSend(page, 'the promoted one', 'Control+Enter');
  await expect(page.getByText('排队的消息（2）· 这一轮跑完按顺序发')).toBeVisible();
  await page.getByRole('button', { name: '编辑' }).first().click(WITHOUT_SCROLLING);
  await expect(page.getByText('排队的消息（1）· 这一轮跑完按顺序发')).toBeVisible();
  await expect(chatInput(page)).toHaveValue('the edited one');
  await page.getByRole('button', { name: '立即发' }).click(WITHOUT_SCROLLING);
  await expect(page.getByText(/排队的消息/u)).toHaveCount(0);
  await expect(page.getByText('the promoted one')).toBeVisible();
  held.release();
});

test('一轮说完分叉：新对话带着原对话的记录（需求 0063）', async ({ page }) => {
  const agentId = await startConversation('MARK_FORK', '先这样，后面再说');
  await openPage(page);
  await openChat(page, agentId);
  await expect(page.getByText('先这样，后面再说')).toBeVisible();
  await page.getByRole('button', { name: '分叉', exact: true }).click(WITHOUT_SCROLLING);
  // 新对话在新页签里打开：输入框空着，上方写着带了原对话的几条
  await expect(page.getByText(/带了.*条记录/u)).toBeVisible();
  await expect(chatInput(page)).toHaveValue('');
  // 不带了：那一条没了，输入框照常能用
  await page.getByRole('button', { name: '不带这段记录' }).click(WITHOUT_SCROLLING);
  await expect(page.getByText(/带了.*条记录/u)).toHaveCount(0);
  // 打开新对话时外壳交给它的 reveal 入参被严格的 schema 收下了（需求 0124）
  expect(await pageErrors(page)).toEqual([]);
});

test('每轮底下「复制」经模型写进系统剪贴板（需求 0124）', async ({
  page,
  context,
  browserName,
}) => {
  // 只记下真的写进去的字，不替换结果
  await page.addInitScript(() => {
    const write = navigator.clipboard.writeText.bind(navigator.clipboard);
    navigator.clipboard.writeText = (text) =>
      write(text).then(() => {
        document.body.dataset.copied = text;
      });
  });
  if (browserName === 'chromium') {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  }
  const agentId = await startConversation('MARK_COPY', 'the answer to copy');
  await openPage(page);
  await openChat(page, agentId);
  await expect(page.getByText('the answer to copy')).toBeVisible();
  await page.getByRole('button', { name: '复制', exact: true }).last().click(WITHOUT_SCROLLING);
  await expect(page.locator('body')).toHaveAttribute('data-copied', 'the answer to copy');
  // WebKit 不能自动授予读剪贴板的权限，只在 Chromium 读回
  if (browserName === 'chromium') {
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('the answer to copy');
  }
});
