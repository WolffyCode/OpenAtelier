// 设置的「界面插件」页（需求 0257、0270，设计验收 1、3、9、22、35 的界面那半）：签了名的回声服务、回声卡现打成包，放进插件仓或发到假插件
// 市场，真 host 连上，在页上点装、卸载、导入、看日志，从页上和画布上看结果
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connectHost } from '@openatelier/testkit/e2e';
import {
  ECHO_CARD_PAGE_CRASH,
  packPluginFixture,
  PLUGIN_SOURCES,
  removePluginHome,
  type HostProcess,
  type PlacedPluginRequest,
} from '@openatelier/testkit/node';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { WITHOUT_SCROLLING, WorkbenchPage } from '../canvas-shell/workbench-page.ts';
import {
  AT,
  CARD_V1,
  CARD_V2,
  ECHO_CARD,
  ECHO_SERVICE,
  SERVICE_V1,
  SERVICE_V2,
  TEST_TIMEOUT_MS,
  withEchoHost,
  withEchoMarket,
} from '../plugins/echo-card-page.ts';
import { openConnectedSettings, SettingsUnderTest } from './settings-page.ts';

const GREETER: PlacedPluginRequest = { source: PLUGIN_SOURCES.greeterNew, version: '0.1.0-beta' };
const GREETER_NAME = '悄悄说';
// 回声卡的前端部分一起就抛错：页面报起不来，host 把它停用
const CARD_CRASHES: PlacedPluginRequest = { ...CARD_V1, overlay: ECHO_CARD_PAGE_CRASH };

test.describe.configure({ timeout: TEST_TIMEOUT_MS });

// 用例自己建的临时目录：超时时用例体会被丢下、finally 不一定跑到，放在 afterEach 里收，挂了也清
const temporaryDirectories: string[] = [];
test.afterEach(async () => {
  for (const directory of temporaryDirectories.splice(0)) {
    // 插件仓里的文件是只读的：按插件仓的办法清（先放开权限再删）
    await removePluginHome(directory);
  }
});
// 断言按中文文案找：浏览器语言定成中文
test.use({ locale: 'zh-CN' });

/** 连上 host、打开设置的「界面插件」页，回设置那一块。 */
async function openPluginsPage(
  page: Page,
  host: HostProcess,
): Promise<{ settings: SettingsUnderTest; tab: Locator }> {
  const settings = await openConnectedSettings(page, host);
  await settings.openPage('界面插件');
  return { settings, tab: settings.region };
}

// 点开要的东西前，先把它滚进它所在的那张卡的视野：卡里能滚，点击不让 Playwright 替我们滚（docs/testing.md）
async function reveal(locator: Locator): Promise<Locator> {
  await locator.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  return locator;
}

function pluginCard(tab: Locator, name: string): Locator {
  return tab.getByRole('button', { name, exact: true });
}

// 下拉框选一项：不经 Playwright 的 selectOption（它会聚焦、可能把元素滚进视野），直接改值、发 change
async function chooseOption(select: Locator, value: string): Promise<void> {
  await select.evaluate((element, wanted) => {
    if (element instanceof HTMLSelectElement) {
      element.value = wanted;
      element.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }, value);
}

// 从列表点开这个插件的详情，展开「卸载…」：写清后果、默认不勾设置和数据；点「卸载」
async function uninstallFrom(settings: SettingsUnderTest, name: string): Promise<void> {
  await click(await reveal(pluginCard(settings.layer('界面插件'), name)));
  const detail = settings.layer(name);
  await click(await reveal(detail.getByRole('button', { name: '卸载…' })));
  await expect(detail.getByText('它存的密钥一律移到废纸篓')).toBeVisible();
  const trashData = detail.getByRole('checkbox', { name: '同时把它的设置和数据移到废纸篓' });
  await expect(trashData).not.toBeChecked();
  const confirm = detail.getByRole('button', { name: '卸载', exact: true });
  await expect(confirm).toBeEnabled();
  await click(await reveal(confirm));
  await expect(detail.getByText('卸载了', { exact: true })).toBeVisible();
}

// 顶上一条「添加 ▾」里的「从本地导入插件包…」（需求 0271）：菜单画在浏览器顶层，不在设置那一块里
async function openImportFromAddMenu(page: Page, tab: Locator): Promise<void> {
  await click(tab.getByRole('button', { name: '添加插件' }).first());
  await click(page.getByRole('menuitem', { name: /从本地导入插件包/u }));
}

// 种类、状态是一排小段（需求 0271）：点那一段
async function chooseChip(tab: Locator, group: string, name: string): Promise<void> {
  await click(
    tab.getByRole('radiogroup', { name: group }).getByRole('radio', { name, exact: true }),
  );
}

// 「系统插件」组标题后面那个「装了几个 / 共几个」
function systemCount(tab: Locator): Locator {
  return tab.getByRole('region', { name: '系统插件' }).getByRole('heading').locator('span').first();
}

async function click(locator: Locator): Promise<void> {
  await locator.click(WITHOUT_SCROLLING);
}

test('0 个插件：「界面插件」页打得开，只有系统插件一组、里面只有设置自己（需求 0269、0304）；市场写还没拉到过总清单，照样列着装着的设置（验收 1 的界面那半）', async ({
  page,
}) => {
  await withEchoHost([], async (host) => {
    const { tab } = await openPluginsPage(page, host);
    await expect(systemCount(tab)).toHaveText('1 / 1');
    // 一张卡都没有的组不画，也不写「还没有装插件」（0304）
    await expect(tab.getByRole('region', { name: '官方插件' })).toHaveCount(0);
    await expect(tab.getByText('还没有装插件')).toHaveCount(0);
    // 设置自己就在用：只有前端的插件，页面报起好了就不再写「已登记」（需求 0298）
    const settingsCard = pluginCard(tab, '设置');
    await expect(settingsCard).toBeVisible();
    await expect(settingsCard).not.toContainText('已登记（还没用到）');
    await click(tab.getByRole('button', { name: '插件市场' }));
    await expect(tab.getByText(/还没拉到过总更新清单/u)).toBeVisible();
    await expect(pluginCard(tab, '设置').getByText('✓ 已安装')).toBeVisible();
  });
});

test('0 个插件（系统插件不算，需求 0269）：空画布正中写「还没有装插件」，点「去装插件」打开设置的「界面插件」页（验收 1 的界面那半，需求 0260）', async ({
  page,
}) => {
  await withEchoHost([], async (host) => {
    // 测试构建默认把夹具插件编进页面，这里不要：插件只有这台 host 上装着的（一个都没有）
    await connectHost(page, host, { hasFixtures: false });
    const canvas = page.getByRole('region', { name: '画布' });
    await expect(canvas.getByText('还没有装插件', { exact: true })).toBeVisible();
    await click(canvas.getByRole('button', { name: '去装插件' }));
    const settings = new SettingsUnderTest(page);
    await expect(systemCount(settings.region)).toHaveText('1 / 1');
  });
});

test('市场列出、搜、筛；从市场装回声卡：步骤卡写要一起装回声服务，装上不重启、写已登记；发了新版本：顶上蓝条、左栏写 2、齿轮有小点（验收 3、4、9 的界面那半）', async ({
  page,
}) => {
  const published = [
    { ...SERVICE_V1, id: ECHO_SERVICE },
    { ...CARD_V1, id: ECHO_CARD },
  ];
  await withEchoMarket({ placed: [], published }, async ({ host, publish }) => {
    // 从没拉到过总清单：打开这一页自己查一次
    const { settings, tab } = await openPluginsPage(page, host);
    await click(tab.getByRole('button', { name: '插件市场' }));
    await expect(pluginCard(tab, '回声服务')).toBeVisible();
    await expect(pluginCard(tab, '回声卡')).toBeVisible();
    // 本机装着的也列着（0304）：设置不在这份总清单里，照样有一张「✓ 已安装」
    await expect(pluginCard(tab, '设置').getByText('✓ 已安装')).toBeVisible();
    const search = tab.getByRole('searchbox', { name: '找插件' });
    await settings.workbench.fillWithoutScrolling(search, 'test-echo-card');
    await expect(tab.getByText('1 个（共 3 个）')).toBeVisible();
    await settings.workbench.fillWithoutScrolling(search, '');
    await chooseChip(tab, '状态', '未安装');
    await expect(tab.getByText('2 个（共 3 个）')).toBeVisible();
    await chooseOption(tab.getByRole('combobox', { name: '分类' }), 'cards');
    await expect(pluginCard(tab, '回声服务')).toHaveCount(0);
    await chooseChip(tab, '类别', '官方插件');
    await expect(tab.getByText('1 个（共 3 个）')).toBeVisible();
    await chooseOption(tab.getByRole('combobox', { name: '分类' }), 'all');
    await chooseChip(tab, '类别', '全部');

    await click(pluginCard(tab, '回声卡').getByRole('button', { name: '安装' }));
    await expect(tab.getByText('要一起装')).toBeVisible();
    await click(tab.getByRole('button', { name: '安装', exact: true }).last());
    await expect(tab.getByText('已经生效 · 没有重启软件')).toBeVisible();
    await page.keyboard.press('Escape');
    await click(tab.getByRole('button', { name: /^已安装/u }));
    await expect(pluginCard(tab, '回声卡').getByText('已登记（还没用到）')).toBeVisible();

    await publish([
      { ...SERVICE_V2, id: ECHO_SERVICE },
      { ...CARD_V2, id: ECHO_CARD },
    ]);
    await click(tab.getByRole('button', { name: '检查更新' }));
    await expect(tab.getByText('打开这一页时查过了：2 个插件有新版本')).toBeVisible();
    await expect(settings.navItem('界面插件')).toContainText('2');
    await expect(settings.gearButton.locator('[data-settings-badge]')).toBeAttached();
    // 不自动更新：回声卡还是 0.1.0-beta → 0.2.0-beta
    await expect(
      pluginCard(tab.getByRole('region', { name: '官方插件' }), '回声卡').getByText('→ 0.2.0-beta'),
    ).toBeVisible();
  });
});

test('卸载回声卡：先展开写清后果，设置和数据默认不勾；卸载后已安装里没有它，市场里看得出以前装过；个人插件留「以前装过」，点「不再显示」就没了；系统插件没有卸载（验收 35 的界面那半）', async ({
  page,
}) => {
  const published = [
    { ...SERVICE_V1, id: ECHO_SERVICE },
    { ...CARD_V1, id: ECHO_CARD },
  ];
  const setup = { placed: [SERVICE_V1, CARD_V1, GREETER], published };
  await withEchoMarket(setup, async ({ host, goOffline }) => {
    const { settings } = await openPluginsPage(page, host);
    const list = settings.layer('界面插件');
    // 停用前先在卡下面说影响（回声卡有卡片种类），点「停用」才停；再打开就启用回来
    const cardSwitch = list.getByRole('switch', { name: '启用「回声卡」' });
    await click(await reveal(cardSwitch));
    await expect(list.getByText(/画布上它的卡变成「需要插件（已停用）」/u)).toBeVisible();
    await click(await reveal(list.getByRole('button', { name: '停用', exact: true })));
    await expect(pluginCard(list, '回声卡').getByText('已停用', { exact: true })).toBeVisible();
    await click(await reveal(cardSwitch));
    await expect(pluginCard(list, '回声卡').getByText('已停用', { exact: true })).toHaveCount(0);

    await click(await reveal(pluginCard(list, '回声服务')));
    const service = settings.layer('回声服务');
    await expect(await reveal(service.getByText(/系统插件不能停用、不能卸载/u))).toBeVisible();
    await expect(service.getByRole('button', { name: '卸载…' })).toHaveCount(0);
    // 点插件往下开详情（target 是 { id }）：没记下一条错误，reveal 一次都没被拒
    expect(await settings.workbench.errors()).toEqual([]);
    await page.keyboard.press('Escape');

    // 一次只露一层：详情那层退掉，才看得见列表上说的那一句
    await uninstallFrom(settings, '回声卡');
    await page.keyboard.press('Escape');
    await expect(list.getByText(/卸载了「回声卡」/u)).toBeVisible();
    await expect(pluginCard(list, '回声卡')).toHaveCount(0);
    await click(list.getByRole('button', { name: '插件市场' }));
    const former = pluginCard(list, '回声卡');
    await expect(former.getByText('以前装过')).toBeVisible();
    await expect(former.getByRole('button', { name: '安装' })).toBeVisible();

    await click(list.getByRole('button', { name: '已安装' }));
    await uninstallFrom(settings, GREETER_NAME);
    await page.keyboard.press('Escape');
    await click(list.getByRole('button', { name: '插件市场' }));
    const formerPersonal = pluginCard(list, GREETER_NAME);
    await expect(formerPersonal.getByText('以前装过')).toBeVisible();
    await click(await reveal(formerPersonal.getByRole('button', { name: '不再显示' })));
    await expect(formerPersonal).toHaveCount(0);

    // 连不上（验收 3 的离线那半）：黄条写连不上和上次拉到的时间，列表照旧，「安装」灰着
    await goOffline();
    await click(list.getByRole('button', { name: '检查更新' }));
    await expect(list.getByText(/连不上，先用上次拉到的清单/u)).toBeVisible();
    await expect(former.getByRole('button', { name: '安装' })).toBeDisabled();
  });
});

test('从本地导入个人插件（包的路径带中文和空格）：第一次导入写「这不是官方插件」和两句信任说明，导入以后在个人插件里；坏包写哪一关没过、什么都没变（验收 22 的界面）', async ({
  page,
}) => {
  const packages = await mkdtemp(join(tmpdir(), '插件 包-'));
  temporaryDirectories.push(packages);
  // 包放在很深的目录里：路径几百个字符、带中文和空格，长路径不能把步骤卡撑宽、把底下的按钮挤出去
  const levels = Array.from({ length: 4 }, (_, index) => `很长的 目录名字 第${index}层`.repeat(5));
  const deep = join(packages, ...levels);
  await mkdir(deep, { recursive: true });
  const packed = await packPluginFixture({
    ...GREETER,
    version: '0.1.0-beta',
    outDirectory: join(deep, '悄悄 说'),
  });
  const broken = join(deep, '坏的 包.oaplugin');
  await writeFile(broken, '这不是插件包');
  // 数据目录也带中文和空格（验收 22：路径都要经得起）
  const home = join(packages, '数据 目录');
  await mkdir(home);
  await withEchoHost(
    [SERVICE_V2, CARD_V1],
    async (host) => {
      const { settings, tab } = await openPluginsPage(page, host);
      const path = tab.getByRole('combobox', { name: '插件包在主机上的路径' });

      await openImportFromAddMenu(page, tab);
      // 框就绪：开卡时主机的起始目录已经在框里（以「/」结尾），再填
      await expect(path).toHaveValue(/\/$/u);
      await settings.workbench.fillWithoutScrolling(path, broken);
      await click(tab.getByRole('button', { name: '导入', exact: true }));
      await expect(tab.getByText(/没做成：/u)).toBeVisible();
      // 「什么都没变」只写一处（步骤卡左下）
      await expect(tab.getByText(/什么都没变/u)).toHaveCount(1);
      await expect(tab.getByText('什么都没变', { exact: true })).toBeVisible();
      await page.keyboard.press('Escape');

      await openImportFromAddMenu(page, tab);
      await expect(path.last()).toHaveValue(/\/$/u);
      await settings.workbench.fillWithoutScrolling(path.last(), packed.file);
      // 开卡后马上在里面打字：那一排的滚动不能停在半路，步骤卡底下的按钮整个露着
      const importButton = tab.getByRole('button', { name: '导入', exact: true }).last();
      await expect(importButton).toBeInViewport({ ratio: 1 });
      await click(importButton);
      await expect(tab.getByText('第一次导入：这不是官方插件，只装你信得过的')).toBeVisible();
      await expect(tab.getByText('它会在这台电脑上以你的权限运行代码').last()).toBeVisible();
      await expect(tab.getByText('这不是官方插件', { exact: true }).last()).toBeVisible();
      await expect(importButton).toBeInViewport({ ratio: 1 });
      await click(importButton);
      await expect(tab.getByText('已经生效 · 没有重启软件')).toBeVisible();
      await page.keyboard.press('Escape');
      const personal = tab.getByRole('region', { name: '个人插件' });
      await expect(pluginCard(personal, GREETER_NAME)).toBeVisible();
    },
    { home },
  );
});

test('回声卡起不来：页顶上红条写有问题已停用，左栏换成红点；看详情、看日志里有停用那一行', async ({
  page,
}) => {
  await withEchoHost([SERVICE_V1, CARD_CRASHES], async (host) => {
    await connectHost(page, host);
    // 从宫格建一张回声卡：前端部分一起就抛错，页面报起不来
    const workbench = new WorkbenchPage(page);
    const cardId = await workbench.createBlankCardByRightClick(AT);
    await workbench.chooseCardType(cardId, '回声卡');
    const settings = new SettingsUnderTest(page);
    await click(settings.gearButton);
    await settings.openPage('界面插件');
    const tab = settings.region;
    await expect(tab.getByText(/回声卡 0\.1\.0-beta 有问题，已停用/u)).toBeVisible();
    await expect(
      settings.navItem('界面插件').getByRole('img', { name: '有问题要看' }),
    ).toBeVisible();
    await click(tab.getByRole('button', { name: '看详情' }).first());
    await click(tab.getByRole('button', { name: '看日志' }).last());
    await expect(tab.getByText(/起不来，停用了/u)).toBeVisible();
  });
});
