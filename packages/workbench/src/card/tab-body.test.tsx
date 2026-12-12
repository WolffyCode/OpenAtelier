import '@openatelier/ui/theme.css';
import { type WorldRect, type WorkbenchRuntime } from '@openatelier/client-core';
import { testRegistryEntryOf } from '@openatelier/client-core/testing';
import { pluginsContract, wireName, type HostId } from '@openatelier/protocol';
import { defineCardType, defineComponent, type CardId, type Context } from '@openatelier/sdk';
import { webView, type ViewProps } from '@openatelier/ui';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import {
  faultyCreateSwitch,
  REPAIRED_TEXT,
  registerTestCards,
  testFaultyCreate,
  testFaultyTab,
  testFaultyView,
} from '../test-cards.tsx';
import {
  activeCanvasIdOf,
  activeCanvasOf,
  cardLocator,
  cardStateOf,
  createCardOfType,
  placeCard,
  renderWorkbench,
  startWorkbenchWithLocalHost,
  testNote,
  TEST_GRID,
} from '../testing.tsx';

// 设置那边「插件」页签、详情、步骤卡的 id（settings/system-tabs）：画布不 import 设置的代码，照它写死
const PLUGINS_TAB_ID = 'openatelier.settings/plugins-tab';
const PLUGIN_DETAIL_KIND = 'openatelier.settings/plugin-detail';
const PLUGIN_STEP_KIND = 'openatelier.settings/plugin-step';
const NOTE_CARD: WorldRect = { x: 12, y: 12, w: 228, h: 308 };
const LATER_PLUGIN = 'alice.later';
const LATER_TYPE = 'alice.later/note';
const OTHER_CARD: WorldRect = { x: 312, y: 12, w: 228, h: 308 };
const confirmDialog = page.getByRole('alertdialog');
const HOSTED_TYPE = 'alice.later/hosted';
const ACTIVATE_METHOD = wireName(pluginsContract, 'activate');
const SETTLE_TIMEOUT_MS = 2000;
const LATER_NAME = { zh: '稍后便签', en: 'Later note' } as const;
const LATER_DISPLAY_NAME = { 'zh-CN': LATER_NAME.zh, en: LATER_NAME.en };
const KEPT_TEXT = '停用前写的字';
const NO_HOST = '没有主机';
const HOST_LABEL = '主机';

function HostedView(props: ViewProps): ReactNode {
  return <output aria-label={HOST_LABEL}>{props.hostId ?? NO_HOST}</output>;
}

// 视图把 ViewProps.hostId 写出来的组件和指向它的卡片种类（需求 0255）
const hosted = defineComponent({
  model: { ...testNote.component.model, type: HOSTED_TYPE },
  views: { web: webView(HostedView) },
  tab: testNote.component.tab,
});
const hostedCardType = defineCardType({
  id: 'alice.later/hosted-card',
  title: '带主机的卡',
  icon: 'note',
  color: 'blue',
  component: HOSTED_TYPE,
  defaultSize: { w: 6, h: 6 },
});

function laterNote() {
  return defineComponent({
    model: { ...testNote.component.model, type: LATER_TYPE },
    views: testNote.component.views,
    tab: testNote.component.tab,
  });
}

afterEach(() => {
  faultyCreateSwitch.isFailing = true;
});

/** 左边一张正常的便签，右边一张 `cardTypeId` 的卡。 */
async function renderBesideNote(
  cardTypeId: string,
): Promise<{ runtime: WorkbenchRuntime; note: CardId; card: CardId }> {
  const { runtime } = await renderWorkbench();
  registerTestCards(runtime);
  const note = await placeCard(runtime, NOTE_CARD);
  const card = await placeCard(runtime, OTHER_CARD, cardTypeId);
  return { runtime, note, card };
}

async function createCardWithComponent(
  runtime: WorkbenchRuntime,
  componentId: string,
  hostId?: HostId,
): Promise<CardId> {
  const { cardId } = await activeCanvasOf(runtime).dispatch('createCard', {
    tab: {
      kind: 'content',
      component: componentId,
      params: {},
      ...(hostId === undefined ? {} : { hostId }),
    },
    size: { w: 6, h: 6 },
    at: { x: 612, y: 12 },
    view: {
      viewport: { x: 0, y: 0, w: 972, h: 652 },
      cell: { w: TEST_GRID.colPx, h: TEST_GRID.rowPx },
    },
  });
  return cardId;
}

describe('视图渲染出错', () => {
  test('只有这个页签显示「内容出错了」和「重试」，记一条错误；标题栏、别的卡照常', async () => {
    const { runtime } = await renderWorkbench();
    registerTestCards(runtime);
    const reportError = vi.spyOn(runtime, 'reportError');
    const note = await placeCard(runtime, NOTE_CARD);
    const card = await placeCard(runtime, OTHER_CARD, testFaultyView.cardType.id);
    const notice = cardLocator(card).getByRole('alert');
    await expect.element(notice).toMatchTextContent(/^内容出错了/);
    await expect.element(notice.getByRole('button', { name: '重试' })).toBeInTheDocument();
    expect(reportError).toHaveBeenCalledWith(
      expect.stringMatching(/视图渲染出错了$/),
      expect.objectContaining({ message: '视图画不出来' }),
    );
    await expect.element(cardLocator(card).getByTitle('出错的视图')).toBeInTheDocument();
    await expect.element(cardLocator(note).getByRole('textbox')).toBeInTheDocument();
    await userEvent.click(cardLocator(card).getByRole('button', { name: '关闭这张卡' }));
    await expect.poll(() => activeCanvasOf(runtime).getState().cards).toHaveLength(1);
  });

  test('修好以后点「重试」重新画视图', async () => {
    const { runtime, card } = await renderBesideNote(testFaultyView.cardType.id);
    const retry = cardLocator(card).getByRole('button', { name: '重试' });
    await userEvent.click(retry);
    await expect.element(cardLocator(card).getByRole('alert')).toBeInTheDocument();
    const content = runtime.componentHost.content(cardStateOf(runtime, card).activeTabId);
    if (content?.status !== 'ready') {
      throw new Error('出错卡的模型应该建好了');
    }
    await content.model.dispatch('repair', {});
    await userEvent.click(retry);
    await expect.element(cardLocator(card).getByText(REPAIRED_TEXT)).toBeInTheDocument();
    expect(cardLocator(card).getByRole('alert').elements()).toHaveLength(0);
  });
});

describe('页签信息算不出来', () => {
  test('标题、图标用卡片类型的名字和图标顶上；只记一次错误', async () => {
    const { runtime } = await renderWorkbench();
    registerTestCards(runtime);
    const reportError = vi.spyOn(runtime, 'reportError');
    await placeCard(runtime, NOTE_CARD);
    const card = await placeCard(runtime, OTHER_CARD, testFaultyTab.cardType.id);
    const title = cardLocator(card).getByTitle('算不出标题');
    await expect.element(title).toBeInTheDocument();
    expect(title.element().querySelector('[data-icon="flask"]')).not.toBeNull();
    const titleErrors = reportError.mock.calls.filter(([message]) =>
      message.endsWith('title 出错了'),
    );
    expect(titleErrors).toHaveLength(1);
  });

  test('「有没有未保存的改动」算不出来时按有处理，关闭时照样确认', async () => {
    const { card } = await renderBesideNote(testFaultyTab.cardType.id);
    await expect.element(cardLocator(card).getByTitle('算不出标题')).toBeInTheDocument();
    await userEvent.click(cardLocator(card).getByRole('button', { name: '关闭这张卡' }));
    await expect
      .element(confirmDialog)
      .toMatchTextContent('这些页签里的改动还没保存，关掉就没了：算不出标题');
  });
});

describe('模型建不起来', () => {
  test('页签显示「内容出错了」；问题解决后点「重试」再建一次', async () => {
    const { runtime, card } = await renderBesideNote(testFaultyCreate.cardType.id);
    const notice = cardLocator(card).getByRole('alert');
    await expect.element(notice).toMatchTextContent(/^内容出错了/);
    const tabId = cardStateOf(runtime, card).activeTabId;
    expect(runtime.componentHost.content(tabId)?.status).toBe('failed');
    faultyCreateSwitch.isFailing = false;
    await userEvent.click(notice.getByRole('button', { name: '重试' }));
    await expect.element(cardLocator(card).getByText(REPAIRED_TEXT)).toBeInTheDocument();
    expect(runtime.componentHost.content(tabId)?.status).toBe('ready');
  });
});

// 插件列表里有「稍后便签」、它在跑：建一张它的卡、写上字（停用、在更新的用例共用）
/** 开始等这张卡第一个页签的模型建好；回的函数读等到了什么，还没回是 `undefined`。 */
function watchReady(
  runtime: WorkbenchRuntime,
  card: CardId,
): () => { readonly model: unknown } | undefined {
  const tabId = cardStateOf(runtime, card).tabs[0]?.id;
  if (tabId === undefined) {
    throw new Error('卡上没有页签');
  }
  let settled: { readonly model: unknown } | undefined;
  void runtime.componentHost.whenReady(tabId).then((model) => {
    settled = { model };
  });
  return () => settled;
}

async function laterNoteWithText() {
  const { host, pages, runtime } = await startWorkbenchWithLocalHost();
  await renderWorkbench({ runtime });
  const listed = { id: LATER_PLUGIN, name: LATER_DISPLAY_NAME };
  const spec = {
    id: LATER_PLUGIN,
    components: [LATER_TYPE],
    inject: ['components'],
    apply: (ctx: Context) => ctx.components.register(laterNote()),
  };
  host.listPlugins([{ ...listed, state: 'running' }]);
  await pages.install(spec);
  const card = await createCardWithComponent(runtime, LATER_TYPE);
  const textbox = cardLocator(card).getByRole('textbox');
  await userEvent.fill(textbox, KEPT_TEXT);
  return { host, pages, runtime, listed, spec, card, textbox };
}

describe('组件打不开', () => {
  test('没有插件声明这个组件：「没有插件提供 <组件>」；登记以后自己显示出来', async () => {
    const { runtime } = await renderWorkbench();
    await placeCard(runtime, NOTE_CARD);
    const card = await createCardWithComponent(runtime, 'openatelier.test/later');
    const notice = cardLocator(card).getByRole('alert');
    await expect.element(notice).toHaveTextContent('没有插件提供 openatelier.test/later');
    runtime.components.register(
      defineComponent({
        model: { ...testNote.component.model, type: 'openatelier.test/later' },
        views: testNote.component.views,
        tab: testNote.component.tab,
      }),
    );
    await expect.element(cardLocator(card).getByRole('textbox')).toBeInTheDocument();
  });

  test('没有插件声明：说没有插件提供；本机 host 登记了提供它的插件以后自己显示出来（需求 0106、0242）', async () => {
    const { pages, runtime } = await startWorkbenchWithLocalHost();
    await renderWorkbench({ runtime });
    await placeCard(runtime, NOTE_CARD);
    const later = laterNote();
    const card = await createCardWithComponent(runtime, LATER_TYPE);
    const notice = cardLocator(card).getByRole('alert');
    await expect.element(notice).toHaveTextContent(`没有插件提供 ${LATER_TYPE}`);
    await pages.install({
      id: LATER_PLUGIN,
      components: [LATER_TYPE],
      inject: ['components'],
      apply: (ctx: Context) => ctx.components.register(later),
    });
    await expect.element(cardLocator(card).getByRole('textbox')).toBeInTheDocument();
  });

  test('插件声明了、正在起：「正在启动 <插件名>」（插件列表里的名字），起好了自己画出来（需求 0255）', async () => {
    const { host, pages, runtime } = await startWorkbenchWithLocalHost();
    await renderWorkbench({ runtime });
    await placeCard(runtime, NOTE_CARD);
    host.listPlugins([{ id: LATER_PLUGIN, name: LATER_DISPLAY_NAME, state: 'running' }]);
    const later = laterNote();
    const applied = Promise.withResolvers<void>();
    const installing = pages.install({
      id: LATER_PLUGIN,
      components: [LATER_TYPE],
      inject: ['components'],
      apply: async (ctx: Context) => {
        await applied.promise;
        ctx.components.register(later);
      },
    });
    const card = await createCardWithComponent(runtime, LATER_TYPE);
    await expect
      .element(cardLocator(card).getByRole('alert'))
      .toHaveTextContent(`正在启动 ${LATER_NAME.zh}`);
    applied.resolve();
    await installing;
    await expect.element(cardLocator(card).getByRole('textbox')).toBeInTheDocument();
  });

  test('前端部分这会儿取不到：「这会儿取不到 <插件>，重连后重试」（需求 0255）', async () => {
    const { host, runtime } = await startWorkbenchWithLocalHost();
    await renderWorkbench({ runtime });
    await placeCard(runtime, NOTE_CARD);
    // 只登记、页面上没有它的文件：同源取不到
    host.register([
      testRegistryEntryOf({ id: LATER_PLUGIN, components: [LATER_TYPE], apply: () => undefined }),
    ]);
    const card = await createCardWithComponent(runtime, LATER_TYPE);
    await expect
      .element(cardLocator(card).getByRole('alert'))
      .toHaveTextContent(`这会儿取不到 ${LATER_PLUGIN}，重连后重试`);
  });

  test('前端部分起不来：「<插件> 起不来」带按诊断码表写的一句话（含原话，需求 0283）；注册表换了代，页签触发新一代，起好了画出来（需求 0255）', async () => {
    const { pages, runtime } = await startWorkbenchWithLocalHost();
    await renderWorkbench({ runtime });
    await placeCard(runtime, NOTE_CARD);
    await pages.install({
      id: LATER_PLUGIN,
      components: [LATER_TYPE],
      apply: () => {
        throw new Error('入口坏了');
      },
    });
    const card = await createCardWithComponent(runtime, LATER_TYPE);
    await expect
      .element(cardLocator(card).getByRole('alert'))
      .toHaveTextContent(`${LATER_PLUGIN} 起不来启动时出错：入口坏了`);
    const later = laterNote();
    await pages.place({
      id: LATER_PLUGIN,
      generation: 2,
      components: [LATER_TYPE],
      inject: ['components'],
      apply: (ctx: Context) => ctx.components.register(later),
    });
    await expect.element(cardLocator(card).getByRole('textbox')).toBeInTheDocument();
  });

  test('插件起好了却没登记它声明的组件：「没登记 <组件>」，等这个页签的在时限里拿到结束（需求 0255）', async () => {
    const { pages, runtime } = await startWorkbenchWithLocalHost();
    await renderWorkbench({ runtime });
    await placeCard(runtime, NOTE_CARD);
    await pages.install({ id: LATER_PLUGIN, components: [LATER_TYPE], apply: () => undefined });
    const card = await createCardWithComponent(runtime, LATER_TYPE);
    await expect
      .element(cardLocator(card).getByRole('alert'))
      .toHaveTextContent(`没登记 ${LATER_TYPE}${LATER_PLUGIN}`);
    // 旧的写法当它还在起，一直等下去：限时等它回
    const settled = watchReady(runtime, card);
    await expect.poll(settled, { timeout: SETTLE_TIMEOUT_MS }).toEqual({ model: undefined });
  });

  test('停用：「<插件名> 已停用，启用后恢复」，内容留着；启用后自己画回来（验收 19 的页面那半，需求 0255）', async () => {
    const { host, pages, listed, spec, card, textbox } = await laterNoteWithText();
    // host 停用一个插件：列表里写停用，注册表撤掉它
    host.listPlugins([{ ...listed, state: 'disabled' }]);
    host.unregister([LATER_PLUGIN]);
    await expect
      .element(cardLocator(card).getByRole('alert'))
      .toHaveTextContent(`${LATER_NAME.zh} 已停用，启用后恢复`);
    host.listPlugins([{ ...listed, state: 'running' }]);
    await pages.place(spec);
    await expect.element(textbox).toHaveValue(KEPT_TEXT);
  });

  test('在更新：「<插件名> 在更新」，等这个页签的接着等，新版本起来后按存着的内容画回来（验收 11 的页面那半，需求 0255）', async () => {
    const { host, pages, runtime, listed, spec, card, textbox } = await laterNoteWithText();
    // host 换版本：列表写在更新，注册表换成新一代（新一代的前端部分这里先卡着不起好）
    const newVersionStarted = Promise.withResolvers<void>();
    host.listPlugins([{ ...listed, state: 'updating' }]);
    const placing = pages.place({
      ...spec,
      generation: 2,
      apply: async (ctx: Context) => {
        await newVersionStarted.promise;
        ctx.components.register(laterNote());
      },
    });
    await expect
      .element(cardLocator(card).getByRole('alert'))
      .toHaveTextContent(`${LATER_NAME.zh} 在更新`);
    // 在更新不算结束：等到新版本的模型建好才回，回的不是空的
    const settled = watchReady(runtime, card);
    host.listPlugins([{ ...listed, state: 'running' }]);
    newVersionStarted.resolve();
    await placing;
    await expect.element(textbox).toHaveValue(KEPT_TEXT);
    await expect.poll(() => settled()?.model).toBeDefined();
  });

  test('起不来被自动停用（需求 0260，设计第 7.2、14.6 节）：写「<插件名> 有问题，已停用」带「看详情」，不是「启用后恢复」；内容留着，重新加载后画回来', async () => {
    const { host, pages, runtime, listed, spec, card, textbox } = await laterNoteWithText();
    const open = vi.spyOn(runtime.settings, 'open').mockResolvedValue();
    host.listPlugins([{ ...listed, state: 'disabled', isStoppedByProblem: true }]);
    host.unregister([LATER_PLUGIN]);
    const alert = cardLocator(card).getByRole('alert');
    await expect
      .element(alert.getByText(`${LATER_NAME.zh} 有问题，已停用`, { exact: true }))
      .toBeInTheDocument();
    await userEvent.click(alert.getByRole('button', { name: '看详情' }));
    expect(open).toHaveBeenCalledWith(PLUGINS_TAB_ID, {
      path: [{ kind: PLUGIN_DETAIL_KIND, target: { id: LATER_PLUGIN } }],
    });
    host.listPlugins([{ ...listed, state: 'running' }]);
    await pages.place(spec);
    await expect.element(textbox).toHaveValue(KEPT_TEXT);
  });

  test('文件被改过、不兼容、在等服务（需求 0260，设计第 14.6 节）：各写一句、带「看详情」，内容留着；「看详情」打开到它在「插件」页签的详情；恢复后画回来', async () => {
    const { host, pages, runtime, listed, spec, card, textbox } = await laterNoteWithText();
    const open = vi.spyOn(runtime.settings, 'open').mockResolvedValue();
    const alert = cardLocator(card).getByRole('alert');
    host.unregister([LATER_PLUGIN]);
    const sentences = [
      ['damaged', `${LATER_NAME.zh} 的文件被改过，没加载`],
      ['incompatible', `${LATER_NAME.zh} 跟软件或它要的插件对不上，没加载`],
      ['waiting', `${LATER_NAME.zh} 要的服务还没装，没加载`],
    ] as const;
    for (const [state, sentence] of sentences) {
      host.listPlugins([{ ...listed, state }]);
      await expect.element(alert.getByText(sentence, { exact: true })).toBeInTheDocument();
    }
    await userEvent.click(alert.getByRole('button', { name: '看详情' }));
    expect(open).toHaveBeenCalledWith(PLUGINS_TAB_ID, {
      path: [{ kind: PLUGIN_DETAIL_KIND, target: { id: LATER_PLUGIN } }],
    });
    host.listPlugins([{ ...listed, state: 'running' }]);
    await pages.place(spec);
    await expect.element(textbox).toHaveValue(KEPT_TEXT);
  });

  test('开发版里被仓库插件顶替（列表写 shadowed，需求 0260）：照常画仓库里那份，不出「文件被改过」这类占位', async () => {
    const { host, listed, card, textbox } = await laterNoteWithText();
    host.listPlugins([{ ...listed, state: 'shadowed' }]);
    await expect.element(textbox).toHaveValue(KEPT_TEXT);
    await expect.element(cardLocator(card).getByRole('alert')).not.toBeInTheDocument();
  });

  test('卸载了（需求 0260，验收 35 的页面那半）：「需要插件 <名字>（已卸载）」带「安装」，内容留着；点了发「装」、打开到它的详情和装的那一步；装回来按存着的内容画回来', async () => {
    const { host, pages, runtime, listed, spec, card, textbox } = await laterNoteWithText();
    const open = vi.spyOn(runtime.settings, 'open').mockResolvedValue();
    const market = runtime.pluginMarket();
    if (market === undefined) {
      throw new Error('没有插件市场');
    }
    const install = vi.spyOn(market, 'call').mockResolvedValue({ operationId: 'op-1' });
    host.listPlugins([
      { ...listed, state: 'running', notInstalled: { isUninstalled: true, canInstall: true } },
    ]);
    host.unregister([LATER_PLUGIN]);
    const alert = cardLocator(card).getByRole('alert');
    await expect
      .element(alert.getByText(`需要插件 ${LATER_NAME.zh}（已卸载）`, { exact: true }))
      .toBeInTheDocument();
    await userEvent.click(alert.getByRole('button', { name: '安装' }));
    await vi.waitFor(() => expect(open).toHaveBeenCalled());
    expect(install).toHaveBeenCalledWith('install', {
      hostId: host.hosts.local()?.hostId,
      ids: [LATER_PLUGIN],
    });
    expect(open).toHaveBeenCalledWith(PLUGINS_TAB_ID, {
      path: [
        { kind: PLUGIN_DETAIL_KIND, target: { id: LATER_PLUGIN } },
        {
          kind: PLUGIN_STEP_KIND,
          target: {
            flow: 'market',
            operationId: 'op-1',
            retry: { action: 'install', ids: [LATER_PLUGIN] },
          },
        },
      ],
    });
    host.listPlugins([{ ...listed, state: 'running' }]);
    await pages.place(spec);
    await expect.element(textbox).toHaveValue(KEPT_TEXT);
  });

  test('从没装过（需求 0260）：总清单里能装的「需要插件 <名字>」带「安装」；装不了的带「看详情」；注册表里有人声明这个组件的（开发版的仓库插件）不算没装', async () => {
    const { host, runtime, listed, card } = await laterNoteWithText();
    vi.spyOn(runtime.settings, 'open').mockResolvedValue();
    const alert = cardLocator(card).getByRole('alert');
    const notInstalled = (canInstall: boolean) => ({
      ...listed,
      state: 'running' as const,
      notInstalled: { isUninstalled: false, canInstall },
    });
    host.listPlugins([notInstalled(true)]);
    await expect.element(cardLocator(card).getByRole('textbox')).toBeInTheDocument();
    host.unregister([LATER_PLUGIN]);
    await expect
      .element(alert.getByText(`需要插件 ${LATER_NAME.zh}`, { exact: true }))
      .toBeInTheDocument();
    await expect.element(alert.getByRole('button', { name: '安装' })).toBeInTheDocument();
    host.listPlugins([notInstalled(false)]);
    await expect.element(alert.getByRole('button', { name: '看详情' })).toBeInTheDocument();
  });

  test('组件已经挂上：没记主机的页签不请主机，后来对着那台主机的新页签照样请它带起后台部分（需求 0255）', async () => {
    const { host, pages, runtime } = await startWorkbenchWithLocalHost();
    await renderWorkbench({ runtime });
    const spec = {
      id: LATER_PLUGIN,
      components: [LATER_TYPE],
      inject: ['components'],
      apply: (ctx: Context) => ctx.components.register(laterNote()),
    };
    await pages.install(spec);
    // 同一代的注册表多了后台部分
    host.register([testRegistryEntryOf({ ...spec, parts: ['page', 'host'] })]);
    await pages.activator.whenSettled();
    const old = await createCardWithComponent(runtime, LATER_TYPE);
    await expect.element(cardLocator(old).getByRole('textbox')).toBeInTheDocument();
    expect(host.peer.requests(ACTIVATE_METHOD)).toEqual([]);
    const hostId = host.hosts.local()?.hostId ?? null;
    if (hostId === null) {
      throw new Error('假本机 host 没连上');
    }
    await createCardWithComponent(runtime, LATER_TYPE, hostId);
    await vi.waitFor(() =>
      expect(host.peer.requests(ACTIVATE_METHOD).map(({ input }) => input)).toEqual([
        { id: LATER_PLUGIN },
      ]),
    );
  });

  test('从宫格建的页签记上插件的主机，视图拿到 ViewProps.hostId；没记主机的页签不给（需求 0255）', async () => {
    const { host, pages, runtime } = await startWorkbenchWithLocalHost();
    await renderWorkbench({ runtime });
    await pages.install({
      id: LATER_PLUGIN,
      components: [HOSTED_TYPE],
      cardTypes: [hostedCardType],
      inject: ['components'],
      apply: (ctx: Context) => ctx.components.register(hosted),
    });
    const hostId = host.hosts.local()?.hostId;
    const canvasId = activeCanvasIdOf(runtime);
    const fromGrid = await createCardOfType(runtime, {
      canvasId,
      cardTypeId: hostedCardType.id,
      at: { x: 12, y: 12 },
    });
    expect(cardStateOf(runtime, fromGrid.cardId).tabs[0]).toMatchObject({ hostId });
    await expect
      .element(cardLocator(fromGrid.cardId).getByRole('status', { name: HOST_LABEL }))
      .toHaveTextContent(hostId ?? '');
    const old = await createCardWithComponent(runtime, HOSTED_TYPE);
    expect(cardStateOf(runtime, old).tabs[0]).not.toHaveProperty('hostId');
    await expect
      .element(cardLocator(old).getByRole('status', { name: HOST_LABEL }))
      .toHaveTextContent(NO_HOST);
  });

  test('组件的视图不是 webView() 做出来的：显示「这个内容现在打不开」', async () => {
    const { runtime } = await renderWorkbench();
    await placeCard(runtime, NOTE_CARD);
    runtime.components.register(
      defineComponent({
        model: { ...testNote.component.model, type: 'openatelier.test/no-web-view' },
        views: { web: { platform: 'web' } },
        tab: testNote.component.tab,
      }),
    );
    const card = await createCardWithComponent(runtime, 'openatelier.test/no-web-view');
    await expect
      .element(cardLocator(card).getByRole('alert'))
      .toMatchTextContent('这个内容现在打不开openatelier.test/no-web-view');
  });
});
