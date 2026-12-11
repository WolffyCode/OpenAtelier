// 画布上的生效（需求 0255，设计验收 6、7、8，23 的页面那半，27 的界面那半）：签了名的演示服务、演示卡现打成包放进真实 host 的
// 插件仓（不走「装」），页面连上它；演示卡的前端部分从 host 同源取，后台部分只请页签对着的那台主机带起来
import { connectHost, WITHOUT_SCROLLING } from '@openatelier/testkit/e2e';
import {
  combineOverlays,
  connectProtocolClient,
  DEMO_CARD_V2,
  DEMO_SERVICE_V2,
  frameOf,
  PLUGIN_SOURCES,
  startHostWithPlugins,
  type HostProcess,
  type PlacedPluginRequest,
  type PluginOverlay,
} from '@openatelier/testkit/node';
import { expect, test, type Page } from '@playwright/test';
import { WorkbenchPage } from '../canvas-shell/workbench-page.ts';

// 只挂示例服务的测试入口：插件都从插件仓读
const HOST_ENTRY = new URL('../../../apps/host/src/testing/example-host.ts', import.meta.url);
// 每个包都要构建、跑一遍记录子进程，再起真实进程
const TEST_TIMEOUT_MS = 240_000;
const V1 = '0.1.0-beta';
const V2 = '0.2.0-beta';
const DEMO_CARD = 'openatelier.demo-card';
const DEMO_CARD_PAGE_FILE = new RegExp(`/plugins/${DEMO_CARD}/[^/]+/~\\d+/page\\.js`);
const SERVICE_V1: PlacedPluginRequest = {
  source: PLUGIN_SOURCES.demoService,
  version: V1,
  isSigned: true,
};
const CARD_V1: PlacedPluginRequest = {
  source: PLUGIN_SOURCES.demoCard,
  version: V1,
  isSigned: true,
};
const AT = { x: 200, y: 200 };
const SCRIPT_RESOURCE = 'script';
const SECOND_WINDOW_TIMEOUT_MS = 30_000;
const EXTENSION_REJECTED = '往口子里插的一条没登记上';
const HOST_APPLIED = 'DEMO_CARD_HOST_PART_APPLIED';
const APPLY_SIGNATURE = 'export function apply(ctx: HostPluginContext): void {';

// 演示卡 v2 的后台部分每起一次往 host 的输出里打一行，数它就知道 host 上起了几份
const COUNT_HOST_APPLIES: PluginOverlay = {
  'src/host/index.ts': (original) => {
    if (!original.includes(APPLY_SIGNATURE)) {
      throw new Error(`演示卡 v2 的后台入口里没有 ${APPLY_SIGNATURE}`);
    }
    return original.replace(
      APPLY_SIGNATURE,
      `${APPLY_SIGNATURE}\n  console.info('${HOST_APPLIED}');`,
    );
  },
};

test.describe.configure({ timeout: TEST_TIMEOUT_MS });
// 断言按中文文案找：浏览器语言定成中文
test.use({ locale: 'zh-CN' });

async function withDemoHost(
  plugins: readonly PlacedPluginRequest[],
  work: (host: HostProcess) => Promise<void>,
): Promise<void> {
  const host = await startHostWithPlugins({ entry: HOST_ENTRY, plugins });
  try {
    await work(host);
  } finally {
    await host.stop();
  }
}

// 这个窗口 import 了几次演示卡的前端部分（加载器先 fetch 一次看取不取得到，那一次不算）
function recordDemoCardPageFiles(page: Page): () => number {
  let count = 0;
  page.on('request', (request) => {
    const isImport = request.resourceType() === SCRIPT_RESOURCE;
    if (isImport && DEMO_CARD_PAGE_FILE.test(request.url())) {
      count += 1;
    }
  });
  return () => count;
}

async function createDemoCard(page: Page, title = '演示卡'): Promise<string> {
  const workbench = new WorkbenchPage(page);
  const cardId = await workbench.createBlankCardByRightClick(AT);
  await workbench.chooseCardType(cardId, title);
  return cardId;
}

async function sendEcho(page: Page, cardId: string, text: string): Promise<void> {
  const workbench = new WorkbenchPage(page);
  const card = workbench.card(cardId);
  await workbench.fillWithoutScrolling(card.getByRole('textbox', { name: '要发的字' }), text);
  await card.getByRole('button', { name: '发送' }).click(WITHOUT_SCROLLING);
  await expect(card.getByText(`回来的：${text}`)).toBeVisible();
}

// 演示服务的「假装这台主机没有回声」：像设置界面那样经 host 的配置服务改
async function setPretendNoEcho(host: HostProcess, isPretending: boolean): Promise<void> {
  const client = await connectProtocolClient(host.url);
  try {
    await client.hello(host.credential);
    client.send({
      t: 'req',
      id: 'req-pretend',
      method: 'openatelier.shell/config.update',
      input: {
        category: 'openatelier.demo-service',
        changes: [{ op: 'set', path: ['pretendNoEcho'], value: isPretending }],
      },
    });
    const reply = await client.next(frameOf('res', 'req-pretend'));
    expect(reply).toMatchObject({ result: { ok: true } });
  } finally {
    client.close();
  }
}

test('从宫格建演示卡：建之前代码没跑；发送回声回来、徽章「点」、ticks 在跳（验收 6）', async ({
  page,
}) => {
  await withDemoHost([SERVICE_V1, CARD_V1], async (host) => {
    const pageFiles = recordDemoCardPageFiles(page);
    await connectHost(page, host);
    const workbench = new WorkbenchPage(page);
    const cardId = await workbench.createBlankCardByRightClick(AT);
    await expect(
      workbench.cardTypeGrid(cardId).getByRole('button', { name: '演示卡', exact: true }),
    ).toBeVisible();
    expect(pageFiles()).toBe(0);
    await workbench.chooseCardType(cardId, '演示卡');
    expect((await workbench.cardState(cardId)).tabs[0]).toMatchObject({ hostId: host.hostId });
    await sendEcho(page, cardId, '你好');
    const card = workbench.card(cardId);
    await expect(card.getByLabel('徽章')).toHaveText('点');
    const ticks = card.getByText(/^ticks：\d+$/);
    const firstTicks = await ticks.textContent();
    await expect(ticks).not.toHaveText(firstTicks ?? '');
    expect(pageFiles()).toBe(1);
  });
});

test('关掉页面再打开：演示卡一画就触发，按存着的内容画回来（验收 7）', async ({ page }) => {
  await withDemoHost([SERVICE_V1, CARD_V1], async (host) => {
    await connectHost(page, host);
    const cardId = await createDemoCard(page);
    const workbench = new WorkbenchPage(page);
    const input = workbench.card(cardId).getByRole('textbox', { name: '要发的字' });
    await workbench.fillWithoutScrolling(input, '存着的字');
    await page.evaluate(() => globalThis.openatelierTest?.storage.flush());
    await connectHost(page, host);
    await expect(input).toHaveValue('存着的字');
    await sendEcho(page, cardId, '回来了');
  });
});

test('两个窗口：前端部分各起一次，演示卡 v2 的后台部分在 host 上只有一份（验收 8）', async ({
  page,
}) => {
  const service: PlacedPluginRequest = { ...SERVICE_V1, version: V2, overlay: DEMO_SERVICE_V2 };
  const card: PlacedPluginRequest = {
    ...CARD_V1,
    version: V2,
    overlay: combineOverlays(DEMO_CARD_V2, COUNT_HOST_APPLIES),
  };
  await withDemoHost([service, card], async (host) => {
    const firstFiles = recordDemoCardPageFiles(page);
    await connectHost(page, host);
    const cardId = await createDemoCard(page, '演示卡 v2');
    await sendEcho(page, cardId, '一号窗口');
    // 第二个窗口从存储读画布：先把刚建的卡写下去
    await page.evaluate(() => globalThis.openatelierTest?.storage.flush());
    const second = await page.context().newPage();
    const secondFiles = recordDemoCardPageFiles(second);
    await connectHost(second, host);
    // 第二个窗口要从头读画布、取前端部分，机器忙时比默认的 5 秒久
    await expect(new WorkbenchPage(second).card(cardId).getByLabel('徽章')).toHaveText('点星', {
      timeout: SECOND_WINDOW_TIMEOUT_MS,
    });
    expect(firstFiles()).toBe(1);
    expect(secondFiles()).toBe(1);
    const applies = host.output().stdout.split(HOST_APPLIED).length - 1;
    expect(applies).toBe(1);
  });
});

test('tester.badge 插只收系统和官方的徽章口子：在页面那侧被拒，演示卡上没有它的徽章（验收 23 的页面那半）', async ({
  page,
}) => {
  await withDemoHost([SERVICE_V1, CARD_V1, { source: PLUGIN_SOURCES.badge }], async (host) => {
    await connectHost(page, host);
    const cardId = await createDemoCard(page);
    const badges = new WorkbenchPage(page).card(cardId).getByLabel('徽章');
    await expect(badges).toHaveText('点');
    await expect
      .poll(() => page.evaluate(() => globalThis.openatelierTest?.warnings() ?? []))
      .toContain(EXTENSION_REJECTED);
    await expect(badges).toHaveText('点');
  });
});

test('「假装没有回声」打开：演示卡写「这台主机没这项能力」、插件不算起不来；关掉恢复（验收 27 的界面那半）', async ({
  page,
}) => {
  await withDemoHost([SERVICE_V1, CARD_V1], async (host) => {
    await connectHost(page, host);
    const cardId = await createDemoCard(page);
    const card = new WorkbenchPage(page).card(cardId);
    await setPretendNoEcho(host, true);
    await expect(card.getByText('这台主机没这项能力')).toBeVisible();
    await expect(card.getByText('服务状态：unavailable')).toBeVisible();
    // 不算起不来：页签不换成「起不来」的占位
    await expect(card.getByRole('alert')).toHaveCount(0);
    await setPretendNoEcho(host, false);
    await expect(card.getByText('这台主机没这项能力')).toHaveCount(0);
    await sendEcho(page, cardId, '又有了');
    // 也没触发换回：回声还是放进去的那一版说的
    await expect(card.getByText(`演示服务 ${V1}`)).toBeVisible();
  });
});
