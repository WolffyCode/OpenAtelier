// 「插件」页签的视图测试（需求 0257）：真插件市场服务连着假本机 host，点界面、看假 host 收到什么
import {
  diagnosticsOf,
  fsContract,
  wireName,
  type ConfirmCard,
  type MarketPlugin,
  type PluginList,
} from '@openatelier/sdk';
import '@openatelier/ui/theme.css';
import {
  testAvailablePlugin,
  testConfirmCard,
  testLatestPlugin,
  testMarketPlugin,
  testPluginList,
} from '@openatelier/testkit';
import { connectedPluginMarket } from '@openatelier/testkit';
import {
  createRecordingClipboard,
  createRecordingOpen,
  createTestModel,
} from '@openatelier/testkit';
import { describe, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import {
  PLUGIN_STEP_KIND,
  pluginDetailModelOf,
  pluginLogModelOf,
  pluginsListModelOf,
  pluginStepModelOf,
} from '../models/plugins.ts';
import { PluginDetailView } from './plugin-detail-view.tsx';
import { PluginLogView } from './plugin-log-view.tsx';
import { PluginStepView } from './plugin-step-view.tsx';
import { PluginsListView } from './plugins-list-view.tsx';
import { mountView, viewProps } from './view-testing.tsx';

const AT = '2026-12-11T08:00:00.000Z';
const METHOD = 'openatelier.shell/plugins.';
const LATEST = testLatestPlugin({
  size: 2048,
  changes: [{ version: '0.2.0-beta', title: 'feat: 多一个徽章', commit: 'aaaaaaaa' }],
});

// 只在真点击派发的那一下里算「亲手点」：捕获阶段一开始记上，冒泡到 window 时（React 的处理都跑完了）抹掉。await 以后才发的
// 请求就不算——比软件里「1 秒以内」更严，正好测出哪个命令没有先同步发请求
let isClicking = false;
window.addEventListener('click', () => (isClicking = true), { capture: true });
window.addEventListener('click', () => (isClicking = false));
const isUserGesture = (): boolean => isClicking;

function connect(list: PluginList, cards: readonly ConfirmCard[] = []) {
  return connectedPluginMarket(list, cards, { isUserGesture });
}

const SERVICE = testMarketPlugin({
  id: 'openatelier.test-echo',
  name: '回声服务',
  kind: 'system',
  hasHost: true,
  latest: LATEST,
});
const CARD = testAvailablePlugin({
  id: 'openatelier.test-echo-card',
  name: '回声卡',
  categories: ['cards'],
  latest: LATEST,
});
const GREETER = testMarketPlugin({
  id: 'tester.greeter-new',
  name: '新的打招呼',
  kind: 'personal',
  origin: 'local',
  author: 'mira',
});

async function showList(
  plugins: readonly MarketPlugin[],
  extra: Parameters<typeof testPluginList>[0] = {},
) {
  const connected = await connect(testPluginList({ plugins: [...plugins], ...extra }));
  const { open, requests } = createRecordingOpen();
  const model = await createTestModel(
    pluginsListModelOf(connected.facade),
    {},
    { open, hosts: connected.hosts },
  );
  mountView(<PluginsListView {...viewProps(model)} />);
  return { ...connected, model, requests };
}

describe('列表卡：已安装和插件市场（需求 0257）', () => {
  test('已安装分组：系统插件写「装了 1 个，共 1 个」，个人插件写作者；卡上的开关、「一直开着」', async () => {
    await showList([SERVICE, CARD, GREETER]);
    await expect.element(page.getByText('1 / 1', { exact: true })).toBeVisible();
    await expect.element(page.getByText('mira · 个人插件')).toBeVisible();
    await expect.element(page.getByText('🔒 一直开着')).toBeVisible();
    await expect.element(page.getByRole('switch', { name: '启用「新的打招呼」' })).toBeVisible();
    // 没装的回声卡不在已安装里
    await expect.element(page.getByRole('button', { name: '回声卡' })).not.toBeInTheDocument();
  });

  test('只装着系统插件（0304）：只有「系统插件」一组，不写「还没有装插件」，页底没有「从本地导入…」', async () => {
    await showList([SERVICE]);
    await expect.element(page.getByText('1 / 1', { exact: true })).toBeVisible();
    const titles = page.getByRole('heading', { level: 3 }).elements();
    expect(titles.map((title) => title.textContent)).toEqual(['系统插件1 / 1']);
    await expect.element(page.getByText('还没有装插件')).not.toBeInTheDocument();
    await expect.element(page.getByRole('button', { name: '从本地导入…' })).not.toBeInTheDocument();
    await expect.element(page.getByRole('button', { name: '拷贝插件版本信息' })).toBeVisible();
  });

  test('插件市场列出本机装着的（0304）：没拉到过总清单也列着，卡上写已安装', async () => {
    // 没拉到过总清单，插件身上就没有清单里的条目
    const unlisted = { ...SERVICE, latest: null, hasUpdate: false };
    await showList([unlisted], { index: { fetchedAt: null, sequence: null, isChecking: false } });
    await userEvent.click(page.getByRole('button', { name: '插件市场' }));
    await expect.element(page.getByText(/还没拉到过总更新清单/u)).toBeVisible();
    const all = page.getByRole('region', { name: '全部插件' });
    await expect.element(all.getByRole('button', { name: '回声服务' })).toBeVisible();
    await expect.element(all.getByText('✓ 已安装')).toBeVisible();
    await expect.element(page.getByText('没有符合的插件')).not.toBeInTheDocument();
  });

  test('切到插件市场：列出总清单里的；搜 id 筛出一个，写「1 个（共 2 个）」；点「安装」发 install、回来的操作 id 往下开步骤卡', async () => {
    const { peer, requests } = await showList([SERVICE, CARD]);
    await userEvent.click(page.getByRole('button', { name: '插件市场' }));
    await userEvent.fill(page.getByRole('searchbox', { name: '找插件' }), 'test-echo-card');
    await expect.element(page.getByText('1 个（共 2 个）')).toBeVisible();
    await userEvent.click(page.getByRole('button', { name: '安装' }));
    await vi.waitFor(() => expect(peer.requests(`${METHOD}install`)).toHaveLength(1));
    expect(peer.reply(`${METHOD}install`, { output: { operationId: 'op-1' } }).input).toEqual({
      ids: [CARD.id],
    });
    await vi.waitFor(() =>
      expect(requests).toContainEqual(
        expect.objectContaining({
          kind: PLUGIN_STEP_KIND,
          target: {
            flow: 'market',
            operationId: 'op-1',
            retry: { action: 'install', ids: [CARD.id] },
          },
        }),
      ),
    );
  });

  test('筛「个人插件」：写这一版要从本地导入，带「从本地导入…」；从没拉到过总清单写明', async () => {
    await showList([SERVICE], { index: { fetchedAt: null, sequence: null, isChecking: false } });
    await userEvent.click(page.getByRole('button', { name: '插件市场' }));
    await expect.element(page.getByText(/还没拉到过总更新清单/u)).toBeVisible();
    await userEvent.click(
      page.getByRole('radiogroup', { name: '类别' }).getByRole('radio', { name: '个人插件' }),
    );
    await expect.element(page.getByText(/这一版个人插件要从本地导入/u)).toBeVisible();
  });

  test('提示：起不来停用的红条写插件名和原因，带出路；点「×」发 dismissNotice；认不出的码原样写', async () => {
    const notices = [
      {
        id: 'n1',
        pluginId: GREETER.id,
        problem: {
          code: 'disabled-by-problem',
          params: { cause: 'apply-failed', version: '0.1.0' },
          at: AT,
        },
      },
      { id: 'n2', problem: { code: 'brand-new-code', params: { x: 1 }, at: AT } },
    ];
    const { peer } = await showList([GREETER], { notices });
    await expect
      .element(page.getByText('新的打招呼 0.1.0 有问题，已停用：启动时出错'))
      .toBeVisible();
    await expect.element(page.getByText('brand-new-code（x=1）')).toBeVisible();
    await userEvent.click(page.getByRole('button', { name: '关掉这条提示' }).first());
    await vi.waitFor(() => expect(peer.requests(`${METHOD}dismissNotice`)).toHaveLength(1));
  });

  test('文件被改过（需求 0260 一审 M1、S1）：换回上一个的系统插件、没加载的插件，原因写成完整的一句、只写一次，不留空括号', async () => {
    const tampered = { reason: 'file-hash', file: 'host.js' };
    const notices = [
      {
        id: 'n1',
        pluginId: SERVICE.id,
        problem: {
          code: 'fallback',
          params: { ...tampered, bad: '0.2.0-beta', now: 'previous', cause: 'files-tampered' },
          at: AT,
        },
      },
      {
        id: 'n2',
        pluginId: GREETER.id,
        problem: {
          code: 'damaged',
          params: { ...tampered, version: '0.1.0', cause: 'files-tampered' },
          at: AT,
        },
      },
    ];
    await showList([SERVICE, GREETER], { notices });
    await expect
      .element(
        page.getByText(
          '回声服务 0.2.0-beta 起不来，已经换回上一个版本：版本目录里的文件被改过（file-hash host.js），没加载',
        ),
      )
      .toBeVisible();
    await expect
      .element(
        page.getByText('新的打招呼 0.1.0：版本目录里的文件被改过（file-hash host.js），没加载'),
      )
      .toBeVisible();
    expect(page.getByText(/（）/u).elements()).toEqual([]);
  });

  test('有新版本：顶上「全部更新（1）」和蓝条；点「全部更新」带上能更新的那几个', async () => {
    const { peer } = await showList([{ ...SERVICE, hasUpdate: true, latest: LATEST }]);
    await expect.element(page.getByText('打开这一页时查过了：1 个插件有新版本')).toBeVisible();
    await userEvent.click(page.getByRole('button', { name: '全部更新（1）' }));
    await vi.waitFor(() => expect(peer.requests(`${METHOD}update`)).toHaveLength(1));
    expect(peer.reply(`${METHOD}update`, { output: { operationId: 'op-2' } }).input).toEqual({
      ids: [SERVICE.id],
    });
  });

  test('手势：点「安装」在点的那一下里发出去；不在点击里发（反例）被拒，写「这一步要你亲手点」，host 什么都没收到', async () => {
    const { peer, model } = await showList([SERVICE, CARD]);
    await userEvent.click(page.getByRole('button', { name: '插件市场' }));
    await model.dispatch('runCardAction', { id: CARD.id });
    await expect.element(page.getByText('这一步要你亲手点')).toBeVisible();
    expect(peer.requests(`${METHOD}install`)).toHaveLength(0);
    await userEvent.click(page.getByRole('button', { name: '安装' }));
    await vi.waitFor(() => expect(peer.requests(`${METHOD}install`)).toHaveLength(1));
  });

  test('连不上：黄条写「连不上」和上次拉到的时间，列表照旧，「安装」灰着', async () => {
    const offline = { fetchedAt: AT, sequence: 1, isChecking: false, error: { kind: 'network' } };
    await showList([SERVICE, CARD], { index: offline });
    await expect.element(page.getByText(/连不上，先用上次拉到的清单/u)).toBeVisible();
    await userEvent.click(page.getByRole('button', { name: '插件市场' }));
    await expect.element(page.getByRole('button', { name: '安装' })).toBeDisabled();
  });

  test('连不上：「全部更新（1）」灰着，直接发 updateAll 也不发到 host', async () => {
    const offline = { fetchedAt: AT, sequence: 1, isChecking: false, error: { kind: 'network' } };
    const updatable = { ...SERVICE, hasUpdate: true, latest: LATEST };
    const { peer, model } = await showList([updatable], { index: offline });
    await expect.element(page.getByRole('button', { name: '全部更新（1）' })).toBeDisabled();
    await model.dispatch('updateAll', {});
    expect(peer.requests(`${METHOD}update`)).toHaveLength(0);
  });

  test('从没拉到过又连不上：黄条换一句，不留空括号', async () => {
    const never = {
      fetchedAt: null,
      sequence: null,
      isChecking: false,
      error: { kind: 'network' },
    };
    await showList([SERVICE], { index: never });
    await expect.element(page.getByText('连不上，还没拉到过总更新清单')).toBeVisible();
  });

  test('打开页签时从没拉到过：只自己查一次（建好、显示挨着来也不连发）', async () => {
    const never = { fetchedAt: null, sequence: null, isChecking: false };
    const { peer, model } = await showList([SERVICE], { index: never });
    model.activate();
    await vi.waitFor(() => expect(peer.requests(`${METHOD}check`)).toHaveLength(1));
    model.activate();
    expect(peer.requests(`${METHOD}check`)).toHaveLength(1);
  });

  test('关开关：有卡片种类的先在卡下面展开说影响，点「停用」才发 setEnabled；没影响的直接发', async () => {
    const withCards = testMarketPlugin({
      id: 'tester.cards',
      name: '有卡的',
      contributes: {
        cardTypes: ['x'],
        commands: 0,
        services: [],
        extensionPoints: [],
        extensions: {},
      },
    });
    const { peer } = await showList([withCards, GREETER]);
    await userEvent.click(page.getByRole('switch', { name: '启用「有卡的」' }));
    await expect.element(page.getByText(/画布上它的卡变成「需要插件（已停用）」/u)).toBeVisible();
    expect(peer.requests(`${METHOD}setEnabled`)).toHaveLength(0);
    await userEvent.click(page.getByRole('button', { name: '停用', exact: true }));
    await vi.waitFor(() => expect(peer.requests(`${METHOD}setEnabled`)).toHaveLength(1));
    expect(peer.reply(`${METHOD}setEnabled`, { output: {} }).input).toEqual({
      id: 'tester.cards',
      enabled: false,
    });
    await userEvent.click(page.getByRole('switch', { name: '启用「新的打招呼」' }));
    await vi.waitFor(() => expect(peer.requests(`${METHOD}setEnabled`)).toHaveLength(1));
  });

  test('以前装过的个人插件：市场里「不再显示」发 dismissUninstalled', async () => {
    const former = testAvailablePlugin({
      id: 'tester.old',
      name: '旧的',
      kind: 'personal',
      latest: null,
      uninstalled: { lastVersion: '0.1.0', at: AT },
    });
    const { peer } = await showList([former]);
    await userEvent.click(page.getByRole('button', { name: '插件市场' }));
    await userEvent.click(page.getByRole('button', { name: '不再显示' }));
    await vi.waitFor(() => expect(peer.requests(`${METHOD}dismissUninstalled`)).toHaveLength(1));
  });
});

async function showStep(card: ConfirmCard, flow: 'market' | 'import' = 'market') {
  const plugin = testMarketPlugin({
    operation: { id: card.operationId, kind: 'awaiting-confirm', cardId: card.id },
  });
  const connected = await connect(testPluginList({ plugins: [plugin] }), [card]);
  const model = await createTestModel(
    pluginStepModelOf(connected.facade),
    { flow, operationId: card.operationId, retry: null },
    { open: createRecordingOpen().open },
  );
  mountView(<PluginStepView {...viewProps(model)} />);
  return { ...connected, model };
}

const [BASE_ITEM] = testConfirmCard().items;
const PLACES_METHOD = wireName(fsContract, 'places');
const DOWNLOADS = '/用户/我 的/下载';

describe('从本地导入的路径框（需求 0260：默认值晚到跟输入拼在一起的偶发）', () => {
  test('点「从本地导入…」：先问主机的「下载」目录，回来以后才开卡，起始路径作为卡的参数带进去', async () => {
    const { peer, requests } = await showList([SERVICE]);
    await userEvent.click(page.getByRole('button', { name: '插件市场' }));
    await userEvent.click(
      page.getByRole('radiogroup', { name: '类别' }).getByRole('radio', { name: '个人插件' }),
    );
    await userEvent.click(page.getByRole('button', { name: '从本地导入…' }).first());
    await vi.waitFor(() => expect(peer.requests(PLACES_METHOD)).toHaveLength(1));
    expect(requests).toEqual([]);
    peer.reply(PLACES_METHOD, {
      output: {
        favorites: [],
        locations: [],
        tags: [],
        known: { home: '/用户/我 的', desktop: null, documents: null, downloads: DOWNLOADS },
      },
    });
    await vi.waitFor(() =>
      expect(requests.map(({ kind, target }) => [kind, target])).toEqual([
        [
          PLUGIN_STEP_KIND,
          { flow: 'import', operationId: null, retry: null, startPath: `${DOWNLOADS}/` },
        ],
      ]),
    );
  });

  test('导入卡建出来时起始路径就在框里；卡自己不再问主机、不再往框里写：你输入的就是框里的（以前默认值晚到会拼在你的字前面）', async () => {
    const connected = await connect(testPluginList({ plugins: [SERVICE] }));
    const model = await createTestModel(
      pluginStepModelOf(connected.facade),
      { flow: 'import', operationId: null, retry: null, startPath: `${DOWNLOADS}/` },
      { open: createRecordingOpen().open, hosts: connected.hosts },
    );
    mountView(<PluginStepView {...viewProps(model)} />);
    const path = page.getByRole('combobox', { name: '插件包在主机上的路径' });
    await expect.element(path).toHaveValue(`${DOWNLOADS}/`);
    const typed = '/别处/我的 插件/新的 打招呼.oaplugin';
    await userEvent.fill(path, typed);
    await expect.element(path).toHaveValue(typed);
    expect(model.getState().path).toBe(typed);
    expect(connected.peer.requests(PLACES_METHOD)).toEqual([]);
  });
});

describe('步骤卡：确认那一步（需求 0257，设计第 14.5 节）', () => {
  test('一起装的系统插件写「要一起装」；信任说明；版本「从 → 到」；点「安装」发 confirm', async () => {
    if (BASE_ITEM === undefined) {
      throw new Error('测试的确认卡上要有一项');
    }
    const card = testConfirmCard({
      items: [
        { ...BASE_ITEM, trust: ['page-code'], plugin: { ...BASE_ITEM.plugin, name: '回声卡' } },
        {
          ...BASE_ITEM,
          reason: 'required',
          trust: ['host-code'],
          plugin: { ...BASE_ITEM.plugin, id: SERVICE.id, name: '回声服务', kind: 'system' },
        },
      ],
    });
    const { peer } = await showStep(card);
    await expect.element(page.getByText('要一起装')).toBeVisible();
    await expect.element(page.getByText('它会在这台电脑上以你的权限运行代码')).toBeVisible();
    await userEvent.click(page.getByRole('button', { name: '安装' }));
    await vi.waitFor(() => expect(peer.requests(`${METHOD}confirm`)).toHaveLength(1));
    expect(peer.reply(`${METHOD}confirm`, { output: {} }).input).toEqual({
      cardId: card.id,
      unchecked: [],
    });
  });

  test('第一次导入个人插件：提醒「这不是官方插件」和两句信任说明；装不上的原因灰掉确认', async () => {
    if (BASE_ITEM === undefined) {
      throw new Error('测试的确认卡上要有一项');
    }
    const card = testConfirmCard({
      items: [
        {
          ...BASE_ITEM,
          change: 'import',
          trust: ['host-code', 'not-official'],
          imported: { comparison: 'new', path: '/下载 目录/新的 打招呼.oaplugin' },
          plugin: { ...BASE_ITEM.plugin, kind: 'personal' },
        },
      ],
      problems: [
        {
          id: BASE_ITEM.plugin.id,
          problem: { code: 'service-missing', params: { service: 'x/y', wanted: '1.0' } },
        },
      ],
    });
    await showStep(card, 'import');
    await expect
      .element(page.getByText('第一次导入：这不是官方插件，只装你信得过的'))
      .toBeVisible();
    await expect.element(page.getByText('这不是官方插件', { exact: true })).toBeVisible();
    await expect.element(page.getByText('本地 · /下载 目录/新的 打招呼.oaplugin')).toBeVisible();
    await expect
      .element(page.getByText(/要的服务 x\/y（第 1.0 版）装好以后没人提供/u))
      .toBeVisible();
    await expect.element(page.getByRole('button', { name: '导入' })).toBeDisabled();
  });

  test('版本过低：问「是否强制覆盖？」，主按钮写「强制覆盖」', async () => {
    if (BASE_ITEM === undefined) {
      throw new Error('测试的确认卡上要有一项');
    }
    const card = testConfirmCard({
      items: [
        {
          ...BASE_ITEM,
          change: 'import',
          imported: { comparison: 'downgrade', path: '/a.oaplugin' },
        },
      ],
    });
    await showStep(card, 'import');
    await expect.element(page.getByText(/是否强制覆盖？/u)).toBeVisible();
    await expect.element(page.getByRole('button', { name: '强制覆盖' })).toBeEnabled();
  });

  test('取消：等 host 回了成功才写「已取消」，左下「什么都没变」只写一处', async () => {
    const card = testConfirmCard();
    const { peer } = await showStep(card);
    await userEvent.click(page.getByRole('button', { name: '取消' }));
    await vi.waitFor(() => expect(peer.requests(`${METHOD}cancel`)).toHaveLength(1));
    await expect.element(page.getByText('已取消', { exact: true })).not.toBeInTheDocument();
    peer.reply(`${METHOD}cancel`, { output: {} });
    await expect.element(page.getByText('已取消', { exact: true })).toBeVisible();
    await expect.element(page.getByText(/什么都没变/u)).toHaveTextContent('什么都没变');
  });

  test('关掉还在等确认的步骤卡：跟 host 说取消', async () => {
    const card = testConfirmCard();
    const { peer, model } = await showStep(card);
    await model.dispose();
    await vi.waitFor(() => expect(peer.requests(`${METHOD}cancel`)).toHaveLength(1));
    expect(peer.reply(`${METHOD}cancel`, { output: {} }).input).toEqual({
      operationId: card.operationId,
    });
  });
});

async function showDetail(plugins: readonly MarketPlugin[], id: string) {
  const connected = await connect(testPluginList({ plugins: [...plugins] }));
  const model = await createTestModel(pluginDetailModelOf(connected.facade), { id }, {});
  mountView(<PluginDetailView {...viewProps(model)} />);
  return { connected, model };
}

// 打开个人插件的详情，点「卸载…」，host 回操作 id、推来卸载的确认卡
async function openUninstall(card: Partial<ConfirmCard> = {}) {
  const shown = await showDetail([GREETER], GREETER.id);
  const { peer } = shown.connected;
  await userEvent.click(page.getByRole('button', { name: '卸载…' }));
  await vi.waitFor(() => expect(peer.requests(`${METHOD}uninstall`)).toHaveLength(1));
  peer.reply(`${METHOD}uninstall`, { output: { operationId: 'op-u' } });
  await expect.element(page.getByText('它存的密钥一律移到废纸篓')).toBeVisible();
  peer.event(`${METHOD}confirmCards`, {
    data: {
      changed: [testConfirmCard({ id: 'card-u', operationId: 'op-u', ...card })],
      removed: [],
    },
    epoch: 'boot-test',
    prevSeq: 0,
    seq: 1,
  });
  return shown;
}

describe('详情：卸载（需求 0257，验收 35 的界面那半）', () => {
  test('系统插件没有「卸载」，写不能停用、不能卸载', async () => {
    await showDetail([SERVICE], SERVICE.id);
    await expect
      .element(page.getByText('系统插件不能停用、不能卸载；别的插件都建在它上面'))
      .toBeVisible();
    await expect.element(page.getByRole('button', { name: '卸载…' })).not.toBeInTheDocument();
  });

  test('点「卸载…」发 uninstall；卡来了展开：卡变占位、密钥一律进废纸篓、默认不勾；勾上点「卸载」发 confirm 带 shouldTrashData', async () => {
    const { connected } = await openUninstall({ canTrashData: true });
    const trashData = page.getByRole('checkbox', { name: '同时把它的设置和数据移到废纸篓' });
    await expect.element(trashData).not.toBeChecked();
    await userEvent.click(trashData);
    await userEvent.click(page.getByRole('button', { name: '卸载', exact: true }));
    await vi.waitFor(() => expect(connected.peer.requests(`${METHOD}confirm`)).toHaveLength(1));
    expect(connected.peer.reply(`${METHOD}confirm`, { output: {} }).input).toEqual({
      cardId: 'card-u',
      unchecked: [],
      shouldTrashData: true,
    });
  });

  test('卸载展开着、还没确认就关掉详情：跟 host 说取消', async () => {
    const { connected, model } = await openUninstall();
    await expect.element(page.getByRole('button', { name: '卸载', exact: true })).toBeEnabled();
    await model.dispose();
    await vi.waitFor(() => expect(connected.peer.requests(`${METHOD}cancel`)).toHaveLength(1));
  });

  test('详情的开关：别的插件用着它，停用前在原处列出来，点「停用」才发', async () => {
    const provider = testMarketPlugin({
      id: 'tester.provider',
      name: '提供方',
      contributes: {
        cardTypes: [],
        commands: 0,
        services: ['tester.provider/x'],
        extensionPoints: [],
        extensions: {},
      },
    });
    const user = testMarketPlugin({
      id: 'tester.user',
      name: '用它的',
      requires: {
        services: { 'tester.provider/x': { version: '1.0', optional: false } },
        extensionPoints: {},
        plugins: {},
      },
    });
    const { connected } = await showDetail([provider, user], provider.id);
    await userEvent.click(page.getByRole('switch', { name: '启用「提供方」' }));
    await expect.element(page.getByText('这些插件会用不了：用它的')).toBeVisible();
    await userEvent.click(page.getByRole('button', { name: '停用', exact: true }));
    await vi.waitFor(() => expect(connected.peer.requests(`${METHOD}setEnabled`)).toHaveLength(1));
  });
});

describe('日志卡（需求 0257，P10）', () => {
  test('读回来的行一行一条，错的、警告的分开上色；「拷贝日志」拷进剪贴板', async () => {
    const connected = await connect(testPluginList({ plugins: [GREETER] }));
    const clipboard = createRecordingClipboard();
    const model = await createTestModel(
      pluginLogModelOf(connected.facade),
      { id: GREETER.id },
      { clipboard: clipboard.clipboard },
    );
    mountView(<PluginLogView {...viewProps(model)} />);
    await vi.waitFor(() => expect(connected.peer.requests(`${METHOD}readLog`)).toHaveLength(1));
    const lines = [
      { at: AT, level: 'error', text: `插件 ${GREETER.id} 起不来` },
      { at: AT, level: 'info', text: `${GREETER.id} 起好了` },
    ];
    connected.peer.reply(`${METHOD}readLog`, { output: { lines, isTruncated: true } });
    await expect.element(page.getByText(`${AT} error 插件 ${GREETER.id} 起不来`)).toBeVisible();
    await expect.element(page.getByText(/只列最近的/u)).toBeVisible();
    await userEvent.click(page.getByRole('button', { name: '拷贝日志' }));
    await vi.waitFor(() => expect(clipboard.writes).toHaveLength(1));
    expect(clipboard.writes[0]).toContain('起不来');
  });
});

// 「已安装」里露出来的 tester.p* 卡有几张
function shownTestCards(): number {
  return document.querySelectorAll('[data-plugin-id^="tester.p"]').length;
}

describe('页底两行、一组多了先收起（需求 0300）', () => {
  test('已安装最下面「拷贝插件版本信息」：拷的就是诊断信息（不带机器名）；市场最下面写插件从哪来，「管理来源」灰着', async () => {
    const connected = await connect(testPluginList({ plugins: [SERVICE, GREETER] }));
    const clipboard = createRecordingClipboard();
    const model = await createTestModel(
      pluginsListModelOf(connected.facade),
      {},
      { open: createRecordingOpen().open, hosts: connected.hosts, clipboard: clipboard.clipboard },
    );
    mountView(<PluginsListView {...viewProps(model)} />);
    await userEvent.click(page.getByRole('button', { name: '拷贝插件版本信息' }));
    await vi.waitFor(() => expect(clipboard.writes).toHaveLength(1));
    expect(clipboard.writes[0]).toBe(diagnosticsOf(model.getState().market.list));
    expect(clipboard.writes[0]).toContain(GREETER.id);
    await userEvent.click(page.getByRole('button', { name: '插件市场' }));
    await expect
      .element(page.getByText('插件从哪来：github.com/WolffyCode/OpenAtelier'))
      .toBeVisible();
    await expect.element(page.getByRole('button', { name: '管理来源' })).toBeDisabled();
  });

  test('一组超过 16 个先露 12 个，「显示其余 n 个」点了全露；16 个以内不收', async () => {
    const many = Array.from({ length: 17 }, (_, index) =>
      testMarketPlugin({
        id: `tester.p${String(index).padStart(2, '0')}`,
        name: `插件${String(index)}`,
        kind: 'personal',
        origin: 'local',
      }),
    );
    await showList(many);
    await expect.poll(shownTestCards).toBe(12);
    await userEvent.click(page.getByRole('button', { name: '显示其余 5 个' }));
    expect(shownTestCards()).toBe(17);
    document.body.replaceChildren();
    await showList(many.slice(0, 16));
    await expect.poll(shownTestCards).toBe(16);
    expect(page.getByRole('button', { name: /^显示其余/ }).elements()).toHaveLength(0);
  });
});

describe('卡片画廊的新样子（需求 0271）', () => {
  const CANVAS = testMarketPlugin({
    id: 'openatelier.canvas',
    name: '画布',
    kind: 'system',
    role: 'canvas',
  });
  const FORMER_CARD = testAvailablePlugin({
    id: 'openatelier.test-echo-card',
    name: '回声卡',
    latest: LATEST,
    bundledVersion: '0.1.0-beta',
    uninstalled: { lastVersion: '0.1.0-beta', at: AT },
  });
  const BROKEN = testMarketPlugin({
    id: 'tester.broken',
    name: '坏掉的',
    kind: 'personal',
    state: 'disabled',
    isEnabled: false,
    disabledReason: 'problem',
    problem: { code: 'apply-failed', at: AT },
  });

  test('卡：图标底板按分类上色，系统插件钢灰；系统插件的来源写哪一层', async () => {
    await showList([CANVAS, SERVICE, GREETER]);
    const canvas = page.getByRole('button', { name: '画布', exact: true });
    await expect.element(canvas).toHaveAttribute('data-plate', 'system');
    await expect.element(canvas.getByText('OpenAtelier · 系统插件 · 界面框架')).toBeVisible();
    await expect
      .element(
        page
          .getByRole('button', { name: '回声服务' })
          .getByText('OpenAtelier · 系统插件 · 协议和引擎'),
      )
      .toBeVisible();
    await expect
      .element(page.getByRole('button', { name: '新的打招呼' }))
      .toHaveAttribute('data-plate', 'cards');
  });

  test('市场里卸载过、软件自带它的：「安装 ▾」里选「装回软件自带的」，发 restoreBundled、往下开装回的步骤卡', async () => {
    const { peer, requests } = await showList([SERVICE, FORMER_CARD]);
    await userEvent.click(page.getByRole('button', { name: '插件市场' }));
    await userEvent.click(page.getByRole('button', { name: '怎么装「回声卡」' }));
    await expect
      .element(page.getByRole('menuitem', { name: /装最新的 0\.2\.0-beta/u }))
      .toBeVisible();
    await userEvent.click(page.getByRole('menuitem', { name: /装回软件自带的 0\.1\.0-beta/u }));
    await vi.waitFor(() => expect(peer.requests(`${METHOD}restoreBundled`)).toHaveLength(1));
    expect(
      peer.reply(`${METHOD}restoreBundled`, { output: { operationId: 'op-r' } }).input,
    ).toEqual({ ids: [FORMER_CARD.id] });
    await vi.waitFor(() =>
      expect(requests).toContainEqual(
        expect.objectContaining({
          kind: PLUGIN_STEP_KIND,
          target: {
            flow: 'restore',
            operationId: 'op-r',
            retry: { action: 'restore-bundled', ids: [FORMER_CARD.id] },
          },
        }),
      ),
    );
  });

  test('连不上时「安装 ▾」里「装最新的」灰着，「装回软件自带的」照样能点', async () => {
    await showList([FORMER_CARD], {
      index: { fetchedAt: AT, sequence: 1, isChecking: false, error: { kind: 'network' } },
    });
    await userEvent.click(page.getByRole('button', { name: '插件市场' }));
    await userEvent.click(page.getByRole('button', { name: '怎么装「回声卡」' }));
    await expect
      .element(page.getByRole('menuitem', { name: /装最新的/u }))
      .toHaveAttribute('aria-disabled', 'true');
    await expect
      .element(page.getByRole('menuitem', { name: /装回软件自带的/u }))
      .toHaveAttribute('aria-disabled', 'false');
  });

  test('「添加 ▾」：「添加开发中的插件…」灰着写「以后」，「从本地导入插件包…」开导入那一层', async () => {
    const { peer } = await showList([SERVICE]);
    await userEvent.click(page.getByRole('button', { name: '添加插件' }));
    await expect
      .element(page.getByRole('menuitem', { name: /添加开发中的插件/u }))
      .toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(page.getByRole('menuitem', { name: /从本地导入插件包/u }));
    await vi.waitFor(() => expect(peer.requests(PLACES_METHOD)).toHaveLength(1));
  });

  test('状态小段带个数，有问题的有了才出；「要处理」大卡写原因，「看全部」筛出有问题的', async () => {
    await showList([SERVICE, GREETER, BROKEN]);
    const statuses = page.getByRole('radiogroup', { name: '状态' });
    await expect.element(statuses.getByRole('radio', { name: '已停用 1' })).toBeVisible();
    await expect.element(statuses.getByRole('radio', { name: '有问题 1' })).toBeVisible();
    const attention = page.getByRole('region', { name: '要处理' });
    await expect.element(attention.getByText('启动时出错')).toBeVisible();
    await userEvent.click(attention.getByRole('button', { name: '看全部 1 个' }));
    await expect
      .element(statuses.getByRole('radio', { name: '有问题 1' }))
      .toHaveAttribute('aria-checked', 'true');
    await expect.element(page.getByRole('region', { name: '要处理' })).not.toBeInTheDocument();
  });
});

// 「版本」那一节里的行
function versionRows(): string[] {
  const section = page
    .getByRole('heading', { level: 3, name: '版本' })
    .element()
    .closest('section');
  const rows = section?.querySelectorAll('[data-settings-row]') ?? [];
  return [...rows].map((row) => row.textContent ?? '');
}

describe('详情的「版本」只写在用的一版，别的版本只是按钮（需求 0271、0304）', () => {
  test('在用的不是自带的那一版、留着上一个：一行在用的，右边「回到上一个版本」「装回软件自带的」两个按钮；点了发 restoreBundled', async () => {
    const updated = testMarketPlugin({
      ...SERVICE,
      version: '0.2.0-beta',
      previousVersion: '0.1.5-beta',
      bundledVersion: '0.1.0-beta',
    });
    const { connected } = await showDetail([updated], updated.id);
    await expect
      .element(page.getByRole('button', { name: '回到上一个版本 0.1.5-beta' }))
      .toBeVisible();
    expect(versionRows()).toEqual([
      '在用 0.2.0-beta · 从插件市场来回到上一个版本 0.1.5-beta装回软件自带的 0.1.0-beta',
    ]);
    await userEvent.click(page.getByRole('button', { name: '装回软件自带的 0.1.0-beta' }));
    await vi.waitFor(() =>
      expect(connected.peer.requests(`${METHOD}restoreBundled`)).toHaveLength(1),
    );
  });

  test('在用的就是自带的那一版、没有上一个：只有在用那一行，一个按钮都没有', async () => {
    const same = testMarketPlugin({
      ...SERVICE,
      version: '0.1.0-beta',
      bundledVersion: '0.1.0-beta',
      origin: 'bundled',
    });
    await showDetail([same], same.id);
    await expect.element(page.getByText('在用 0.1.0-beta · 从软件自带来')).toBeVisible();
    expect(versionRows()).toEqual(['在用 0.1.0-beta · 从软件自带来']);
  });

  test('没装、软件自带它的：一行「没装」带「装回软件自带的」', async () => {
    const gone = testAvailablePlugin({ ...CARD, bundledVersion: '0.1.0-beta' });
    await showDetail([gone], gone.id);
    await expect
      .element(page.getByRole('button', { name: '装回软件自带的 0.1.0-beta' }))
      .toBeVisible();
    expect(versionRows()).toEqual(['没装装回软件自带的 0.1.0-beta']);
  });
});
