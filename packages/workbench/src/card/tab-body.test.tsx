import '@openatelier/ui/theme.css';
import {
  createTestLocalHost,
  startWorkbench,
  testHostReport,
  testManifestOf,
  type WorldRect,
  type WorkbenchRuntime,
} from '@openatelier/client-core';
import { defineComponent, type CardId, type Context } from '@openatelier/sdk';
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
  activeCanvasOf,
  cardLocator,
  cardStateOf,
  placeCard,
  renderWorkbench,
  testNote,
  testWorkbenchOptions,
  TEST_GRID,
} from '../testing.tsx';

const NOTE_CARD: WorldRect = { x: 12, y: 12, w: 228, h: 308 };
const LATER_PLUGIN = 'alice.later';
const LATER_TYPE = 'alice.later/note';
const OTHER_CARD: WorldRect = { x: 312, y: 12, w: 228, h: 308 };
const confirmDialog = page.getByRole('alertdialog');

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
): Promise<CardId> {
  const { cardId } = await activeCanvasOf(runtime).dispatch('createCard', {
    tab: { kind: 'content', component: componentId, params: {} },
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
    const content = runtime.tabContent(cardStateOf(runtime, card).activeTabId);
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
    expect(title.element().querySelector('.lucide-flask-conical')).not.toBeNull();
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
    expect(runtime.tabContent(tabId)?.status).toBe('failed');
    faultyCreateSwitch.isFailing = false;
    await userEvent.click(notice.getByRole('button', { name: '重试' }));
    await expect.element(cardLocator(card).getByText(REPAIRED_TEXT)).toBeInTheDocument();
    expect(runtime.tabContent(tabId)?.status).toBe('ready');
  });
});

describe('组件打不开', () => {
  test('组件没登记时显示「这个内容现在打不开」和组件 id；登记以后自己显示出来', async () => {
    const { runtime } = await renderWorkbench();
    await placeCard(runtime, NOTE_CARD);
    const card = await createCardWithComponent(runtime, 'openatelier.test/later');
    const notice = cardLocator(card).getByRole('alert');
    await expect.element(notice).toMatchTextContent('这个内容现在打不开openatelier.test/later');
    runtime.components.register(
      defineComponent({
        model: { ...testNote.component.model, type: 'openatelier.test/later' },
        views: testNote.component.views,
        tab: testNote.component.tab,
      }),
    );
    await expect.element(cardLocator(card).getByRole('textbox')).toBeInTheDocument();
  });

  test('组件是某个插件声明的：写出需要哪个插件、它现在怎么了；本机 host 报它运行以后自己显示出来（需求 0106、0111）', async () => {
    const options = testWorkbenchOptions();
    const host = createTestLocalHost({ root: options.root });
    const runtime = await startWorkbench(options);
    runtime.components.register(testNote.component);
    runtime.cardTypes.register(testNote.cardType);
    await renderWorkbench({ runtime });
    await placeCard(runtime, NOTE_CARD);
    const later = defineComponent({
      model: { ...testNote.component.model, type: LATER_TYPE },
      views: testNote.component.views,
      tab: testNote.component.tab,
    });
    await runtime.installedPlugins.install([
      {
        id: LATER_PLUGIN,
        role: 'third-party',
        manifest: { ...testManifestOf(LATER_PLUGIN, [LATER_TYPE]), name: '晚到的卡' },
        load: () =>
          Promise.resolve({
            inject: ['components'],
            apply: (ctx: Context) => ctx.components.register(later),
          }),
        isDisabled: true,
      },
    ]);
    const card = await createCardWithComponent(runtime, LATER_TYPE);
    const notice = cardLocator(card).getByRole('alert');
    await expect.element(notice).toMatchTextContent(`需要插件「晚到的卡」（已停用）${LATER_TYPE}`);
    host.report([testHostReport(LATER_PLUGIN, 'running')]);
    await expect.element(cardLocator(card).getByRole('textbox')).toBeInTheDocument();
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
