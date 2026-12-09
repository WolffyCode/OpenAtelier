import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { agentIdSchema, agentsContract, workspaceIdSchema, type Agent } from '@openatelier/sdk';
import { startHeadlessClient } from '@openatelier/testkit/headless';
import { fakeAgent, type FakeAgentsHost } from '@openatelier/testkit/node';
import { expect, type Locator, type Page } from '@playwright/test';
import { WorkbenchPage, type WorldRect } from '../canvas-shell/workbench-page.ts';

// agent对话树的卡片类型
const TREE_CARD = 'openatelier.agent-tree/tree';

// agent对话框的组件 id（就是它模型的 type）
const CHAT_COMPONENT = 'openatelier.chat/chat';

/** 画布上一个 agent对话框页签。 */
export interface ChatTab {
  readonly cardId: string;
  readonly tabId: string;
  readonly params: unknown;
}

/** 页面上的一棵 agent对话树：卡片、页签，以及树的根元素。 */
export interface TreeCard {
  readonly cardId: string;
  readonly tabId: string;
  /** 树的滚动区（不在搜索时是 `role=tree`）。 */
  readonly body: Locator;
  /** 整张卡：顶上的状态条、提示、「新对话」都在里面。 */
  readonly card: Locator;
}

/** agent对话树里存下的一个项目，跟模型状态里的一样。 */
interface TreeProjectState {
  readonly hostId: string;
  readonly workspaceId: string;
  readonly path: string;
}

/** 测 agent对话树用的页面：在 `WorkbenchPage` 上加接假 host、开树、加项目、找行这几样。 */
export class TreePage extends WorkbenchPage {
  /** 打开测试页面、把假 host 接成本机 host，回接好了的页面。 */
  static async openConnected(page: Page, fakeHost: FakeAgentsHost): Promise<TreePage> {
    const workbench = new TreePage(page);
    await workbench.open();
    await workbench.connect(fakeHost);
    return workbench;
  }

  /** 经测试钩子把假 host 登记成本机 host，跟入口登记走同一条路；等到连上。 */
  async connect(fakeHost: FakeAgentsHost): Promise<void> {
    await this.page.evaluate(
      ({ address, credential }) =>
        globalThis.openatelierTest?.hosts.add({ address, credential, isLocal: true }),
      { address: fakeHost.url, credential: fakeHost.credential },
    );
    await expect
      .poll(() =>
        this.page.evaluate(() => globalThis.openatelierTest?.hosts.list()[0]?.state ?? null),
      )
      .toBe('online');
  }

  /** 画布上开着的 agent对话框页签：在哪张卡、页签 id、打开的是哪个对话。 */
  async chatTabs(): Promise<ChatTab[]> {
    const canvas = await this.canvas();
    return canvas.cards.flatMap((card) =>
      card.tabs.flatMap((tab) =>
        tab.kind === 'content' && tab.component === CHAT_COMPONENT
          ? [{ cardId: card.id, tabId: tab.id, params: tab.params }]
          : [],
      ),
    );
  }

  /** agent对话框页签里草稿放进的目录（不放项目时是 `null`）；不是草稿、还没拿到对话数据时是 `undefined`。 */
  async draftWorkspaceOf(tabId: string): Promise<string | null | undefined> {
    const draft = draftOf(await this.tabState(tabId));
    if (draft === undefined || !('workspaceId' in draft)) {
      return undefined;
    }
    return typeof draft.workspaceId === 'string' ? draft.workspaceId : null;
  }

  /** 把还没写的布局和页签内容马上写进存储，刷新页面前用。 */
  async flushStorage(): Promise<void> {
    await this.page.evaluate(() => globalThis.openatelierTest?.storage.flush());
  }

  /** 这棵树现在选中的那一行的 key；没选中时是 `null`。 */
  async selectedKeyOf(tree: TreeCard): Promise<string | null> {
    const state = await this.tabState(tree.tabId);
    const isTreeState = typeof state === 'object' && state !== null && 'selectedKey' in state;
    return isTreeState && typeof state.selectedKey === 'string' ? state.selectedKey : null;
  }

  /** 新建一棵 agent对话树：给了 `rect` 就正好摆在那一块，没给按新卡的规则找地方。 */
  async openTree(rect?: WorldRect): Promise<TreeCard> {
    const { cardId, tabId } =
      rect === undefined ? await this.createCard(TREE_CARD) : await this.placeCard(TREE_CARD, rect);
    const card = this.card(cardId);
    return { cardId, tabId, card, body: card.getByRole('tree') };
  }

  /** 树里 key 为 `key` 的那一行。 */
  row(tree: TreeCard, key: string): Locator {
    return tree.card.locator(`[data-row-key="${key}"]`);
  }

  /** 这棵树存下的项目，按树里的先后；路径是 host 规范化过的。 */
  async projects(tree: TreeCard): Promise<readonly TreeProjectState[]> {
    return treeProjectsOf(await this.tabState(tree.tabId));
  }

  /** 按路径给这棵树加一个项目（经树的命令给路径，不走文件选择器），等它出现在树上，回存下来的项目。 */
  async addProject(tree: TreeCard, path: string): Promise<TreeProjectState> {
    await this.dispatchTab(tree.tabId, 'addProject', { path });
    const project = (await this.projects(tree)).at(-1);
    if (project === undefined) {
      throw new Error(`没能把 ${path} 加进树里`);
    }
    await expect(this.row(tree, projectKeyOf(project))).toBeVisible();
    return project;
  }
}

function objectField(value: unknown, field: string): object | undefined {
  if (typeof value !== 'object' || value === null || !(field in value)) {
    return undefined;
  }
  const fieldValue: unknown = Reflect.get(value, field);
  return typeof fieldValue === 'object' && fieldValue !== null ? fieldValue : undefined;
}

// agent对话框模型状态里的草稿：对话还是草稿时才有
function draftOf(state: unknown): object | undefined {
  const conversation = objectField(state, 'conversation');
  const isDraft = conversation !== undefined && Reflect.get(conversation, 'phase') === 'draft';
  return isDraft ? objectField(conversation, 'draft') : undefined;
}

function treeProjectsOf(state: unknown): readonly TreeProjectState[] {
  if (typeof state !== 'object' || state === null || !('projects' in state)) {
    return [];
  }
  const { projects } = state;
  return Array.isArray(projects) ? projects.filter(isTreeProject) : [];
}

function isTreeProject(value: unknown): value is TreeProjectState {
  return typeof value === 'object' && value !== null && 'workspaceId' in value && 'path' in value;
}

/** 项目行的 key，跟 agent对话树模型里的写法一样。 */
export function projectKeyOf(project: {
  readonly hostId: string;
  readonly workspaceId: string;
}): string {
  return `project/${project.hostId}/${project.workspaceId}`;
}

/** 对话行的 key，跟 agent对话树模型里的写法一样。 */
export function conversationKeyOf(hostId: string, agentId: string): string {
  return `conversation/${hostId}/${agentId}`;
}

const HOUR_MS = 3_600_000;

/** `hours` 小时前的时刻，ISO 写法；摆归档时间用。 */
export function hoursAgo(hours: number): string {
  return new Date(Date.now() - hours * HOUR_MS).toISOString();
}

/** 在假 host 的用户目录下建一个目录，回它的路径。 */
export async function makeFolder(fakeHost: FakeAgentsHost, name: string): Promise<string> {
  const path = join(fakeHost.userHome, `${name}-${randomUUID().slice(0, 8)}`);
  await mkdir(path, { recursive: true });
  return path;
}

/** 在假 host 上摆一个放在这个项目里的对话；`minutesAgo` 是最后一次发消息在几分钟前。 */
export async function putConversation(
  fakeHost: FakeAgentsHost,
  project: TreeProjectState,
  fields: Partial<Agent> & { readonly minutesAgo?: number } = {},
): Promise<Agent> {
  const { minutesAgo = 1, ...rest } = fields;
  const time = new Date(Date.now() - minutesAgo * 60_000).toISOString();
  const agent = fakeAgent({
    id: agentIdSchema.parse(randomUUID()),
    workspaceId: workspaceIdSchema.parse(project.workspaceId),
    cwd: project.path,
    title: '对话',
    createdAt: time,
    updatedAt: time,
    lastUserMessageAt: time,
    ...rest,
  });
  await fakeHost.control.putAgent(agent);
  return agent;
}

/** 像另一个客户端那样在假 host 上开一个不带目录的对话（host 给它建私有目录），改上标题、停下来。 */
export async function createLooseConversation(
  fakeHost: FakeAgentsHost,
  title: string,
): Promise<Agent> {
  const client = startHeadlessClient({
    endpoints: [{ address: fakeHost.url, credential: fakeHost.credential }],
  });
  try {
    const hostId = await client.hosts.whenOnline(fakeHost.url);
    const created = await client.hosts.proxy(agentsContract).call('create', {
      hostId,
      agentId: agentIdSchema.parse(randomUUID()),
      provider: 'claude',
      message: { messageId: randomUUID(), text: title },
    });
    return await fakeHost.control.patchAgent(created.id, { title, status: 'idle' });
  } finally {
    await client.close();
  }
}

/** 列表最底下的「已归档 N」那一行（需求 0168）。 */
export function archivedEntryOf(tree: TreeCard): Locator {
  return tree.card.locator('[data-kind="archivedEntry"]');
}

/** 一行行尾的状态点（转圈、彩色圆点），跑完看过的没有。行首的 CLI 图标也是图（需求 0134），按 `data-state` 认出状态点。 */
export function stateMarkOf(row: Locator): Locator {
  return row.locator('[role="img"][data-state]');
}
