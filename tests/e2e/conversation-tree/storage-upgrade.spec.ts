// 对话插件拆成对话树和对话两个插件以后（需求 0119），用户第 1 版存储里的对话树卡、对话卡升级上来照常能用。
// 先在页面同源的空白页里按第 1 版的样子建好数据库，再打开工作台：升级在真实的 IndexedDB 里跑。
import { workspacesContract } from '@openatelier/sdk';
import { startHeadlessClient } from '@openatelier/testkit/headless';
import { startFakeAgentsHost, type FakeAgentsHost } from '@openatelier/testkit/node';
import { expect, test, type Page } from '@playwright/test';
import { WITHOUT_SCROLLING } from '../canvas-shell/workbench-page.ts';
import {
  conversationKeyOf,
  createLooseConversation,
  makeFolder,
  projectKeyOf,
  putConversation,
  TreePage,
} from './tree-page.ts';

test.use({ locale: 'zh-CN' });

// 第 1 版时的 id：对话树和对话卡在一个插件里，打开对话的场景借对话卡的组件类型
const V1 = {
  tree: 'openatelier.agents/tree',
  chat: 'openatelier.agents/chat',
  scene: 'openatelier.agents/chat',
} as const;
const AGENT_SCENE = 'openatelier.core/agent';
const TREE_COMPONENT = 'openatelier.agent-tree/tree';
const CHAT_COMPONENT = 'openatelier.chat/chat';

// 跟 apps/web 的存储一样的库名、表和索引（idb-requests.ts 的 createStores）
const DATABASE = {
  name: 'openatelier-workbench',
  version: 1,
  metaKey: 'main',
  tabStatesByCanvas: 'canvasId',
} as const;
// 同源的空白页：在工作台加载之前建库，页面一开就按旧库升级
const SEED_PATH = '/__storage-v1-seed';

const IDS = {
  canvas: 'canvas_v1seed',
  treeCard: 'card_v1tree',
  treeTab: 'tab_v1tree',
  chatCard: 'card_v1chat',
  chatTab: 'tab_v1chat',
} as const;
const TREE_RECT = { col: 0, row: 0, w: 6, h: 14 };
const CHAT_RECT = { col: 6, row: 0, w: 14, h: 16 };
// 对话树、对话卡当时存下来的页签内容的版本（各自模型的 persistedVersion）
const TREE_PERSISTED_VERSION = 3;
const CHAT_PERSISTED_VERSION = 1;

/** 树里加过的一个项目，跟对话树存下来的一样。 */
interface SeedProject {
  readonly hostId: string;
  readonly workspaceId: string;
  readonly path: string;
}

/** 像另一个客户端那样在假 host 上打开一个目录，当成树里加过的项目。 */
async function openProject(path: string): Promise<SeedProject> {
  const client = startHeadlessClient({
    endpoints: [{ address: fakeHost.url, credential: fakeHost.credential }],
  });
  try {
    const hostId = await client.hosts.whenOnline(fakeHost.url);
    const workspace = await client.hosts.proxy(workspacesContract).call('open', { hostId, path });
    return { hostId, workspaceId: workspace.id, path: workspace.path };
  } finally {
    await client.close();
  }
}

let fakeHost: FakeAgentsHost;

test.beforeAll(async () => {
  fakeHost = await startFakeAgentsHost();
});

test.afterAll(async () => {
  await fakeHost?.stop();
});

/**
 * 第 1 版的三张表：一张对话树卡（加过 `project`、置顶了 `pinnedKey`，打开对话固定进那张对话卡），
 * 一张开着 `agentId` 的对话卡。
 */
function v1Records(seed: {
  readonly agentId: string;
  readonly project: SeedProject;
  readonly pinnedKey: string;
}) {
  const { agentId, project, pinnedKey } = seed;
  const meta = {
    activeCanvasId: IDS.canvas,
    canvasOrder: [IDS.canvas],
    editorEpoch: 0,
    isPersistenceGranted: false,
  };
  const canvas = {
    id: IDS.canvas,
    name: '升级前',
    icon: 'code',
    scrollCol: 0,
    cards: [
      {
        id: IDS.treeCard,
        status: 'normal',
        rect: TREE_RECT,
        activeTabId: IDS.treeTab,
        tabs: [
          {
            id: IDS.treeTab,
            kind: 'content',
            component: V1.tree,
            params: {},
            bound: { [V1.scene]: IDS.chatCard },
          },
        ],
      },
      {
        id: IDS.chatCard,
        status: 'normal',
        rect: CHAT_RECT,
        activeTabId: IDS.chatTab,
        tabs: [
          {
            id: IDS.chatTab,
            kind: 'content',
            component: V1.chat,
            params: { hostId: fakeHost.hostId, agentId },
          },
        ],
      },
    ],
  };
  const treeState = {
    tabId: IDS.treeTab,
    canvasId: IDS.canvas,
    component: V1.tree,
    version: TREE_PERSISTED_VERSION,
    state: {
      projects: [project],
      collapsedKeys: [],
      expandedKeys: [],
      searchQuery: null,
      archivedView: null,
      pinnedKeys: [pinnedKey],
    },
  };
  const chatState = {
    tabId: IDS.chatTab,
    canvasId: IDS.canvas,
    component: V1.chat,
    version: CHAT_PERSISTED_VERSION,
    state: { expandedKeys: [], dismissedSubagentIds: [] },
  };
  return { meta, canvas, tabStates: [treeState, chatState] };
}

async function seedVersion1(page: Page, records: ReturnType<typeof v1Records>): Promise<void> {
  await page.route(`**${SEED_PATH}`, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>seed</title>' }),
  );
  await page.goto(SEED_PATH);
  await page.evaluate(
    ({ database, seed }) =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open(database.name, database.version);
        request.addEventListener('upgradeneeded', () => {
          const db = request.result;
          db.createObjectStore('meta');
          db.createObjectStore('canvases', { keyPath: 'id' });
          db.createObjectStore('tabStates', { keyPath: 'tabId' }).createIndex(
            database.tabStatesByCanvas,
            'canvasId',
          );
          db.createObjectStore('quarantine', { autoIncrement: true });
          const transaction = request.transaction;
          transaction?.objectStore('meta').put(seed.meta, database.metaKey);
          transaction?.objectStore('canvases').put(seed.canvas);
          for (const tabState of seed.tabStates) {
            transaction?.objectStore('tabStates').put(tabState);
          }
        });
        request.addEventListener('success', () => {
          request.result.close();
          resolve();
        });
        request.addEventListener('error', () => reject(request.error));
      }),
    { database: DATABASE, seed: records },
  );
}

function databaseVersion(page: Page): Promise<number> {
  return page.evaluate(async (name) => {
    const databases = await indexedDB.databases();
    return databases.find((database) => database.name === name)?.version ?? 0;
  }, DATABASE.name);
}

test('第 1 版存储里的对话树卡、对话卡升级后照常显示；点对话开进原来固定住的那张对话卡，什么都没进隔离表', async ({
  page,
}) => {
  const opened = await createLooseConversation(fakeHost, '升级前开着的对话');
  const next = await createLooseConversation(fakeHost, '升级后从树上打开的对话');
  const project = await openProject(await makeFolder(fakeHost, 'upgrade'));
  const pinned = await putConversation(fakeHost, project, { title: '升级前置顶的对话' });
  const pinnedKey = conversationKeyOf(project.hostId, pinned.id);
  await seedVersion1(page, v1Records({ agentId: opened.id, project, pinnedKey }));

  const workbench = new TreePage(page);
  await workbench.open();
  await workbench.connect(fakeHost);
  expect(await databaseVersion(page)).toBe(2);

  const canvas = await workbench.canvas();
  expect(
    canvas.cards.map((card) => card.tabs.map((tab) => tab.kind === 'content' && tab.component)),
  ).toEqual([[TREE_COMPONENT], [CHAT_COMPONENT]]);
  const [treeTab] = canvas.cards[0]?.tabs ?? [];
  expect(treeTab).toMatchObject({ bound: { [AGENT_SCENE]: IDS.chatCard } });
  await expect(workbench.header(IDS.chatCard)).toContainText('升级前开着的对话');

  // 对话树的页签内容也迁过来了：加过的项目、置顶的对话还在树上，置顶的排在最上面
  const tree = workbench.card(IDS.treeCard);
  const rowKeys = () =>
    tree
      .locator('[data-row-key]')
      .evaluateAll((rows) => rows.map((row) => row.getAttribute('data-row-key')));
  await expect
    .poll(async () => (await rowKeys()).slice(0, 4))
    .toEqual(['section/pinned', pinnedKey, 'section/projects', projectKeyOf(project)]);

  const row = tree.locator(`[data-row-key="${conversationKeyOf(fakeHost.hostId, next.id)}"]`);
  await row.click(WITHOUT_SCROLLING);
  await expect
    .poll(async () => (await workbench.chatTabs()).map((tab) => [tab.cardId, tab.params]))
    .toEqual([
      [IDS.chatCard, { hostId: fakeHost.hostId, agentId: opened.id }],
      [IDS.chatCard, { hostId: fakeHost.hostId, agentId: next.id }],
    ]);
  await expect(workbench.header(IDS.chatCard)).toContainText('升级后从树上打开的对话');

  const dump = await page.evaluate(() => globalThis.openatelierTest?.storage.dump());
  expect(dump?.quarantine).toEqual([]);
  expect(dump?.tabStates.map((entry) => entry.value)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ tabId: IDS.treeTab, component: TREE_COMPONENT }),
      expect.objectContaining({ tabId: IDS.chatTab, component: CHAT_COMPONENT }),
    ]),
  );
});
