import '@openatelier/ui/theme.css';
import {
  factoryRuleOf,
  groupCardOf,
  type ContentTabState,
  type WorkbenchRuntime,
} from '@openatelier/client-core';
import {
  defineCardType,
  defineComponent,
  defineModel,
  z,
  type CardId,
  type Context,
  type ModelHandleOf,
  type TabId,
} from '@openatelier/sdk';
import { webView, type ViewProps } from '@openatelier/ui';
import type { ReactNode } from 'react';
import { describe, expect, test } from 'vitest';
import { locators, page, userEvent, type Locator } from 'vitest/browser';
import {
  activeCanvasIdOf,
  activeCanvasOf,
  addIdleCanvas,
  addTabOfType,
  cardLocator,
  cardStateOf,
  placeCard,
  renderWorkbench,
} from '../testing.tsx';

const TEXT = 'openatelier.test/text';
const WEB = 'openatelier.test/web';
const VIDEO = 'openatelier.test/video';
const PLAIN = { platform: 'web' } as const;
const LINKS_RECT = { col: 0, row: 0, w: 6, h: 8 };
const NOTE_RECT = { col: 20, row: 0, w: 6, h: 6 };

const linksModel = defineModel({
  type: 'openatelier.test/links',
  params: z.object({}),
  commands: {
    open: {
      input: z.object({ kind: z.string(), title: z.string() }),
      output: z.unknown(),
      describe: '打开一个东西',
      visibility: 'internal',
      risk: 'safe',
    },
    focus: {
      input: z.object({ cardId: z.custom<CardId>(), tabId: z.custom<TabId>() }),
      output: z.unknown(),
      describe: '切到一个页签',
      visibility: 'internal',
      risk: 'safe',
    },
  },
  create(ctx: Context, _params: Record<string, never>) {
    return {
      state: {},
      commands: {
        open: ({ kind, title }) => ctx.open.request({ kind, target: { title } }),
        focus: ({ cardId, tabId }) => ctx.open.focus(cardId, tabId),
      },
    };
  },
});

function LinksView(props: ViewProps<ModelHandleOf<typeof linksModel>>): ReactNode {
  return <span>{props.model.id}</span>;
}

const testLinks = {
  component: defineComponent({
    model: linksModel,
    views: { web: webView(LinksView) },
    tab: { title: () => '链接', icon: () => 'link', isDirty: () => false },
    opens: {
      [TEXT]: { target: 'bound', group: 'companion' },
      [WEB]: { target: 'bound', group: 'companion' },
      [VIDEO]: { target: 'new' },
    },
  }),
  cardType: defineCardType({
    id: 'openatelier.test/links',
    title: '链接',
    icon: 'link',
    color: 'purple',
    defaultSize: { w: 6, h: 8 },
    component: 'openatelier.test/links',
  }),
};

// 文本页、网页：只差类型 id、名字和接哪种场景
function pageCard(name: string, look: { readonly title: string; readonly kind: string }) {
  const type = `openatelier.test/${name}`;
  const model = defineModel({
    type,
    params: z.object({ title: z.string().default('') }),
    commands: {
      reveal: {
        input: z.object({ target: z.unknown(), hints: z.unknown() }),
        output: z.void(),
        describe: '打开到它时调',
        visibility: 'internal',
        risk: 'safe',
      },
    },
    identity: (state: { title: string }) => ({ title: state.title }),
    create(_ctx: Context, params: { title: string }) {
      return { state: { title: params.title }, commands: { reveal: () => undefined } };
    },
  });
  return {
    component: defineComponent({
      model,
      views: { web: PLAIN },
      tab: { title: (state) => state.title, icon: () => 'file-text', isDirty: () => false },
      accepts: [look.kind],
    }),
    cardType: defineCardType({
      id: type,
      title: look.title,
      icon: 'file-text',
      color: 'teal',
      defaultSize: { w: 6, h: 6 },
      component: type,
    }),
  };
}

const testText = pageCard('text-page', { title: '文本', kind: TEXT });
const testWeb = pageCard('web-page', { title: '网页', kind: WEB });

async function renderLinks(): Promise<{
  runtime: WorkbenchRuntime;
  links: CardId;
  linksTab: TabId;
}> {
  const { runtime } = await renderWorkbench();
  for (const card of [testLinks, testText, testWeb]) {
    runtime.components.register(card.component);
    runtime.cardTypes.register(card.cardType);
  }
  const links = await placeCard(runtime, LINKS_RECT, testLinks.cardType.id);
  const linksTab = activeCanvasOf(runtime)
    .getState()
    .cards.find((card) => card.id === links)?.activeTabId;
  if (linksTab === undefined) {
    throw new Error('链接卡没有页签');
  }
  await expect.poll(() => runtime.tabContent(linksTab)?.status).toBe('ready');
  return { runtime, links, linksTab };
}

async function open(
  runtime: WorkbenchRuntime,
  tabId: TabId,
  link: { kind: string; title: string },
) {
  const content = runtime.tabContent(tabId);
  if (content?.status !== 'ready') {
    throw new Error('链接页签还没建好');
  }
  return content.model.dispatch('open', link);
}

function contentTab(runtime: WorkbenchRuntime, tabId: TabId): ContentTabState | undefined {
  const tab = activeCanvasOf(runtime)
    .getState()
    .cards.flatMap((card) => card.tabs)
    .find((each) => each.id === tabId);
  return tab?.kind === 'content' ? tab : undefined;
}

// 「文本、网页」出厂是一起新增后固定，开出来的卡记在画布的组上（需求 0150）
function companionCardOf(runtime: WorkbenchRuntime, linksTab: TabId): CardId | undefined {
  const rule = factoryRuleOf({ id: linksTab }, testLinks.component.opens ?? {}, TEXT);
  if (rule?.target !== 'bound') {
    return undefined;
  }
  return groupCardOf(activeCanvasOf(runtime).getState(), rule.group);
}

declare module 'vitest/browser' {
  interface LocatorSelectors {
    /** 联动设置里某种场景那一行。 */
    getByLinkRow(kind: string): Locator;
  }
}

// 按场景 id 找行：按文字找的定位器在行里的文字一变就找不到了
locators.extend({
  getByLinkRow(kind: string) {
    return `css=[data-link-row="${kind}"]`;
  },
});

const panel = page.getByRole('dialog', { name: '联动' });

async function openPanel(links: CardId): Promise<void> {
  await cardLocator(links).getByRole('button', { name: '联动', exact: true }).click();
  await expect.element(panel).toBeInTheDocument();
}

describe('联动设置', () => {
  test('卡片的联动按钮打开整张卡每个页签的设置；每种场景一行，标出出厂默认；改了以后标改过、按钮上有小点', async () => {
    const { runtime, links, linksTab } = await renderLinks();
    await openPanel(links);
    await expect.element(panel).toMatchTextContent('这张卡的 1 个页签');
    expect(panel.element().querySelectorAll('[data-link-row]')).toHaveLength(3);
    const webRow = panel.getByLinkRow(WEB);
    await expect
      .element(webRow.getByRole('button', { name: /新增后固定/ }))
      .toHaveAttribute('aria-pressed', 'true');
    await expect
      .element(webRow.getByRole('button', { name: /新增后固定/ }))
      .toMatchTextContent('默认');
    await webRow.getByRole('button', { name: /每次新增/ }).click();
    await expect
      .poll(() => contentTab(runtime, linksTab)?.jump)
      .toEqual({ [WEB]: { target: 'new' } });
    await expect.element(webRow).toMatchTextContent('改过');
    await expect.element(webRow).toMatchTextContent('每次新开一张卡');
    const button = cardLocator(links).getByRole('button', { name: '联动', exact: true });
    expect(button.element().parentElement?.dataset.changed).toBe('true');
    await panel.getByRole('button', { name: '恢复出厂默认' }).click();
    await expect.poll(() => contentTab(runtime, linksTab)?.jump).toEqual({});
    await userEvent.keyboard('{Escape}');
    await expect.element(panel).not.toBeInTheDocument();
  });

  test('「同一张」多选：不是新增后固定的灰着；去掉一种它就单独一张，别的行跟着变', async () => {
    const { runtime, links, linksTab } = await renderLinks();
    await openPanel(links);
    const textRow = panel.getByLinkRow(TEXT);
    await expect.element(textRow).toMatchTextContent('和 网页');
    await textRow.getByRole('button', { name: /和 网页/ }).click();
    const menu = page.getByRole('menu');
    await expect
      .element(menu.getByRole('menuitemcheckbox', { name: /先设成「新增后固定」/ }))
      .toBeDisabled();
    await menu.getByRole('menuitemcheckbox', { name: /网页/ }).click();
    await expect.poll(() => Object.keys(contentTab(runtime, linksTab)?.jump ?? {})).toEqual([WEB]);
    await expect.element(textRow).toMatchTextContent('单独一张');
    await expect.element(panel.getByLinkRow(WEB)).toMatchTextContent('单独一张');
    await userEvent.keyboard('{Escape}');
    await expect.element(menu).not.toBeInTheDocument();
    await expect.element(panel).toBeInTheDocument();
  });

  test('选择已有：画布上每张卡亮出「开到这张」，Esc 只取消点选；点一张就记下它，面板不关', async () => {
    const { runtime, links, linksTab } = await renderLinks();
    const note = await placeCard(runtime, NOTE_RECT);
    await openPanel(links);
    const textRow = panel.getByLinkRow(TEXT);
    await textRow.getByRole('button', { name: /选择已有/ }).click();
    await expect.element(page.getByRole('button', { name: '开进这张卡自己' })).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await expect.element(page.getByRole('button', { name: '开到这张' })).not.toBeInTheDocument();
    await expect.element(panel).toBeInTheDocument();
    await textRow.getByRole('button', { name: /选择已有/ }).click();
    await page.getByRole('button', { name: '开到这张' }).click();
    await expect
      .poll(() => contentTab(runtime, linksTab)?.jump)
      .toEqual({ [TEXT]: { target: 'existing', cardId: note } });
    await expect.element(textRow).toMatchTextContent('开进');
    await expect.element(panel).toBeInTheDocument();
  });

  test('页签右键的「联动设置…」只管这一个页签，底下能恢复出厂默认', async () => {
    const { runtime, links } = await renderLinks();
    const canvasId = activeCanvasIdOf(runtime);
    const { tabId } = await addTabOfType(runtime, {
      canvasId,
      cardId: links,
      cardTypeId: testLinks.cardType.id,
    });
    await expect.poll(() => runtime.tabContent(tabId)?.status).toBe('ready');
    const tabElement = document.querySelector(`[data-tab-id="${tabId}"]`);
    tabElement?.dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, clientX: 50, clientY: 50 }),
    );
    await page.getByRole('menuitem', { name: '联动设置…' }).click();
    await expect.element(panel).toMatchTextContent('只管这个页签');
    expect(panel.element().querySelectorAll('[data-link-row]')).toHaveLength(3);
    await expect.element(panel.getByRole('button', { name: '恢复出厂默认' })).toBeDisabled();
  });
});

describe('打开以后', () => {
  test('新开一张卡固定住，卡闪一下；停在联动按钮上画线、目标卡描边、发起页签亮小点；按住 ⌥ 画全部', async () => {
    const { runtime, links, linksTab } = await renderLinks();
    await open(runtime, linksTab, { kind: TEXT, title: 'a.md' });
    const bound = companionCardOf(runtime, linksTab);
    expect(bound).toBeDefined();
    await expect.poll(() => document.querySelectorAll('[class*="cardFlash"]').length).toBe(1);
    const line = `[data-link-from="${linksTab}"][data-link-to="${bound}"]`;
    await expect.poll(() => document.querySelector(line)?.getAttribute('data-flash')).toBe('true');
    await expect.poll(() => document.querySelector(line), { timeout: 4000 }).toBeNull();
    await cardLocator(links).getByRole('button', { name: '联动', exact: true }).hover();
    await expect.poll(() => document.querySelector(line)).not.toBeNull();
    expect(document.querySelector(`[data-link-target="${bound}"]`)).not.toBeNull();
    expect(document.querySelector(`[data-link-source="${linksTab}"]`)).not.toBeNull();
    await page.getByRole('region', { name: '画布' }).hover({ position: { x: 600, y: 500 } });
    await expect.poll(() => document.querySelector(line)).toBeNull();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt' }));
    await expect.poll(() => document.querySelector(line)).not.toBeNull();
    window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Alt' }));
    await expect.poll(() => document.querySelector(line)).toBeNull();
  });

  test('连到滚出去没画出来的卡：线照样连过去，按它在画布上的位置算（需求 0023）', async () => {
    const { runtime, links, linksTab } = await renderLinks();
    await open(runtime, linksTab, { kind: TEXT, title: 'a.md' });
    const bound = companionCardOf(runtime, linksTab);
    if (bound === undefined) {
      throw new Error('没有开出联动的卡');
    }
    const boundCard = cardStateOf(runtime, bound);
    const size = boundCard.status === 'floating' ? { w: 6, h: 6 } : boundCard.rect;
    await activeCanvasOf(runtime).dispatch('moveCard', {
      cardId: bound,
      rect: { col: 80, row: 0, w: size.w, h: size.h },
    });
    await expect.poll(() => document.querySelector(`[data-card-id="${bound}"]`)).toBeNull();
    await cardLocator(links).getByRole('button', { name: '联动', exact: true }).hover();
    const line = `[data-link-from="${linksTab}"][data-link-to="${bound}"]`;
    await expect.poll(() => document.querySelector(line)).not.toBeNull();
  });

  test('ctx.open.focus 切到滚出去的卡：画布滚过去、卡闪一下，跟「在画布上找到这张卡」一样（需求 0034）', async () => {
    const { runtime, linksTab } = await renderLinks();
    await open(runtime, linksTab, { kind: TEXT, title: 'a.md' });
    const bound = companionCardOf(runtime, linksTab);
    if (bound === undefined) {
      throw new Error('没有开出联动的卡');
    }
    // 新开时那一下闪完了再挪走：卡滚出去时闪的框只是没画，到时间才算完
    await expect.poll(() => document.querySelectorAll('[class*="cardFlash"]').length).toBe(1);
    await expect
      .poll(() => document.querySelectorAll('[class*="cardFlash"]').length, { timeout: 4000 })
      .toBe(0);
    const boundCard = cardStateOf(runtime, bound);
    const size = boundCard.status === 'floating' ? { w: 6, h: 6 } : boundCard.rect;
    await activeCanvasOf(runtime).dispatch('moveCard', {
      cardId: bound,
      rect: { col: 80, row: 0, w: size.w, h: size.h },
    });
    await expect.poll(() => document.querySelector(`[data-card-id="${bound}"]`)).toBeNull();
    const content = runtime.tabContent(linksTab);
    if (content?.status !== 'ready') {
      throw new Error('链接页签还没建好');
    }
    const boundTab = cardStateOf(runtime, bound).activeTabId;
    expect(await content.model.dispatch('focus', { cardId: bound, tabId: boundTab })).toEqual({
      status: 'focused',
      cardId: bound,
      tabId: boundTab,
    });
    await expect.poll(() => document.querySelector(`[data-card-id="${bound}"]`)).not.toBeNull();
    await expect.poll(() => document.querySelectorAll('[class*="cardFlash"]').length).toBe(1);
  });

  test('关有联动的卡先说清楚关联着谁、被谁关联；没有组件能接时提示', async () => {
    const { runtime, links, linksTab } = await renderLinks();
    await open(runtime, linksTab, { kind: TEXT, title: 'a.md' });
    const bound = companionCardOf(runtime, linksTab);
    await cardLocator(bound ?? links)
      .getByRole('button', { name: '关闭这张卡' })
      .click();
    const dialog = page.getByRole('alertdialog');
    await expect.element(dialog).toMatchTextContent('被这些关联');
    await expect.element(dialog).toMatchTextContent('「链接」的「文本、网页」→ 这张卡');
    await dialog.getByRole('button', { name: '仍然关掉' }).click();
    await expect.poll(() => activeCanvasOf(runtime).getState().cards).toHaveLength(1);
    expect(await open(runtime, linksTab, { kind: VIDEO, title: 'x' })).toEqual({
      status: 'rejected',
      reason: 'no-acceptor',
    });
    await expect.element(page.getByText('没有能显示它的卡片')).toBeInTheDocument();
  });

  test('落在不在前台的画布上：图标栏它的图标上有提示点，切过去就消失', async () => {
    const { runtime, linksTab } = await renderLinks();
    const firstCanvasId = activeCanvasIdOf(runtime);
    const otherCanvasId = await addIdleCanvas(runtime, { name: '画布 2', icon: 'house' });
    await runtime.canvasList.dispatch('activateCanvas', { canvasId: otherCanvasId });
    await open(runtime, linksTab, { kind: WEB, title: 'b.html' });
    await expect
      .poll(() => document.querySelector(`[data-canvas-hint="${firstCanvasId}"]`))
      .not.toBeNull();
    await runtime.canvasList.dispatch('activateCanvas', { canvasId: firstCanvasId });
    await expect
      .poll(() => document.querySelector(`[data-canvas-hint="${firstCanvasId}"]`))
      .toBeNull();
  });
});
