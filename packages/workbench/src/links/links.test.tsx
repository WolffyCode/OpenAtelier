import '@openatelier/ui/theme.css';
import {
  CARD_GAP,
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
  type OpensDeclaration,
  type TabId,
} from '@openatelier/sdk';
import { webView, type ViewProps } from '@openatelier/ui';
import type { ReactNode } from 'react';
import { describe, expect, test, vi } from 'vitest';
import { page, userEvent, type Locator } from 'vitest/browser';
import {
  activeCanvasIdOf,
  activeCanvasOf,
  addIdleCanvas,
  addTabOfType,
  cardLocator,
  cameraOnScreen,
  cardStateOf,
  placeCard,
  provideTestSettings,
  renderWorkbench,
} from '../testing.tsx';
import { asUserGesture } from '../kernel-page-testing.tsx';
import { TRAFFIC_BAND } from '../window-chrome/traffic-chip.ts';
import { stubDesktopWindow } from '../window-chrome/window-chrome-testing.ts';

const TEXT = 'openatelier.test/text';
const WEB = 'openatelier.test/web';
const VIDEO = 'openatelier.test/video';
const PLAIN = { platform: 'web' } as const;
const LINKS_RECT = { x: 12, y: 12, w: 168, h: 308 };
const NOTE_RECT = { x: 612, y: 12, w: 168, h: 228 };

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

// 文本页、网页、相册：只差类型 id、名字、接哪种场景，相册还会打开网页
function pageCard(
  name: string,
  look: { readonly title: string; readonly kind: string; readonly opens?: OpensDeclaration },
) {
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
      tab: {
        // 直接放上画布、没打开过东西的没有标题，写卡片类型的名字
        title: (state) => (state.title === '' ? look.title : state.title),
        icon: () => 'file',
        isDirty: () => false,
      },
      accepts: [look.kind],
      ...(look.opens === undefined ? {} : { opens: look.opens }),
    }),
    cardType: defineCardType({
      id: type,
      title: look.title,
      icon: 'file',
      color: 'teal',
      defaultSize: { w: 6, h: 6 },
      component: type,
    }),
  };
}

const testText = pageCard('text-page', { title: '文本', kind: TEXT });
const testWeb = pageCard('web-page', { title: '网页', kind: WEB });
// 打开的一方在 opens 里写了这种打开叫什么（需求 0152）：面板里先用它，不用接收方的名字
const testGallery = pageCard('gallery', {
  title: '相册',
  kind: 'openatelier.test/photo',
  opens: { [WEB]: { target: 'new', title: '点开网页' } },
});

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
  await expect.poll(() => runtime.componentHost.content(linksTab)?.status).toBe('ready');
  return { runtime, links, linksTab };
}

/** 画布边上有没有胶囊。 */
function isBeaconShown(): boolean {
  return document.querySelector('[data-edge-beacon]') !== null;
}

async function open(
  runtime: WorkbenchRuntime,
  tabId: TabId,
  link: { kind: string; title: string },
) {
  const content = runtime.componentHost.content(tabId);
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

const panel = page.getByRole('dialog', { name: '联动' });
const canvasArea = page.getByRole('region', { name: '画布' });
const BLANK_SPOT = { x: 600, y: 500 };

function linkButtonOf(cardId: CardId): Locator {
  return cardLocator(cardId).getByRole('button', { name: '联动', exact: true });
}

async function openPanel(cardId: CardId): Promise<void> {
  await linkButtonOf(cardId).click();
  await expect.element(panel).toBeInTheDocument();
}

function choicesOf(kindName: string): Locator {
  return panel.getByRole('radiogroup', { name: kindName });
}

/** 一条线的箭头尖在画布区里的位置：箭头那一段从尖开始画（link-geometry.ts 的 head）。 */
function arrowTipOf(lineSelector: string): { x: number; y: number } {
  const paths = document.querySelectorAll(`${lineSelector} path`);
  const head = paths.item(paths.length - 1).getAttribute('d') ?? '';
  const match = /^M(-?[\d.]+) (-?[\d.]+)/u.exec(head);
  if (match === null) {
    throw new Error(`读不出箭头尖：${head}`);
  }
  return { x: Number(match[1]), y: Number(match[2]) };
}

/** 等 `count` 帧（假了 setTimeout 时 expect.poll 等不了）。 */
async function nextFrames(count: number): Promise<void> {
  for (let frame = 0; frame < count; frame += 1) {
    await new Promise((resolve) => requestAnimationFrame(resolve));
  }
}

const HIDE_OVERLAYS = '{Meta>}{Backslash}{/Meta}';

function countOf(selector: string): number {
  return document.querySelectorAll(selector).length;
}

// 远到画不出来（只画眼前和四周外扩 1/4 屏的卡）
const FAR_AWAY_X = 5000;

describe('联动面板', () => {
  test('「联动」按钮开整张卡的面板：顶上写是哪张卡，每种功能四选一、标出出厂默认；改了出「恢复默认」、按钮有小点；Esc 关、焦点回到按钮', async () => {
    const { runtime, links, linksTab } = await renderLinks();
    await openPanel(links);
    await expect.element(panel).toMatchTextContent(/联动链接这张卡/);
    await expect.element(linkButtonOf(links)).toHaveAttribute('aria-expanded', 'true');
    expect(countOf('[class*="ownerRing"]')).toBe(1);
    // 三种功能各一组；没有组件能接的那种叫「打开别的内容」，面板里绝不出现场景 id
    expect(panel.element().querySelectorAll('[role="radiogroup"]')).toHaveLength(3);
    await expect.element(choicesOf('打开别的内容')).toBeInTheDocument();
    expect(panel.element().textContent).not.toContain('openatelier.test/');
    const webTogether = choicesOf('网页').getByRole('radio', { name: /新增后跟别的一起固定/ });
    await expect.element(webTogether).toHaveAttribute('aria-checked', 'true');
    await expect.element(webTogether).toMatchTextContent('（默认）');
    await choicesOf('网页')
      .getByRole('radio', { name: /每次新增/ })
      .click();
    await expect
      .poll(() => contentTab(runtime, linksTab)?.jump)
      .toEqual({ [WEB]: { target: 'new' } });
    await expect
      .element(choicesOf('网页').getByRole('radio', { name: /每次新增/ }))
      .toHaveAttribute('aria-checked', 'true');
    expect(linkButtonOf(links).element().parentElement?.dataset.changed).toBe('true');
    await panel.getByRole('button', { name: '恢复默认' }).click();
    await expect.poll(() => contentTab(runtime, linksTab)?.jump).toEqual({});
    await expect.element(panel.getByRole('button', { name: '恢复默认' })).not.toBeInTheDocument();
    // 输入法选字时的 Esc 是取消候选，面板不关
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', isComposing: true }));
    await expect.element(panel).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await expect.element(panel).not.toBeInTheDocument();
    expect(document.activeElement).toBe(linkButtonOf(links).element());
    expect(countOf('[class*="ownerRing"]')).toBe(0);
  });

  test('「新增后跟别的一起固定」：多选清单写页签名和功能名，没勾的写现在是什么；勾上去掉各组同步；刚选还没勾时规则不变', async () => {
    const { runtime, links, linksTab } = await renderLinks();
    await openPanel(links);
    const textList = choicesOf('文本');
    await expect
      .element(textList.getByRole('checkbox', { name: /网页/ }))
      .toHaveAttribute('aria-checked', 'true');
    await expect
      .element(textList.getByRole('checkbox', { name: /打开别的内容/ }))
      .toMatchTextContent('现在每次新增');
    // 去掉网页：网页单独一组成了「新增后固定」，文本这边还停在「一起固定」等着再勾
    await textList.getByRole('checkbox', { name: /网页/ }).click();
    await expect.poll(() => Object.keys(contentTab(runtime, linksTab)?.jump ?? {})).toEqual([WEB]);
    await expect
      .element(choicesOf('网页').getByRole('radio', { name: /^新增后固定/ }))
      .toHaveAttribute('aria-checked', 'true');
    await expect
      .element(textList.getByRole('radio', { name: /新增后跟别的一起固定/ }))
      .toHaveAttribute('aria-checked', 'true');
    // 一次勾两个：每次新增的那个先改成新增后固定再并进来，三组都显示同一组
    await textList.getByRole('checkbox', { name: /网页/ }).click();
    await textList.getByRole('checkbox', { name: /打开别的内容/ }).click();
    await expect
      .element(choicesOf('打开别的内容').getByRole('checkbox', { name: /文本/ }))
      .toHaveAttribute('aria-checked', 'true');
    await expect
      .element(choicesOf('网页').getByRole('checkbox', { name: /打开别的内容/ }))
      .toHaveAttribute('aria-checked', 'true');
    await panel.getByRole('button', { name: '恢复默认' }).click();
    await expect.poll(() => contentTab(runtime, linksTab)?.jump).toEqual({});
    // 每次新增的选「一起固定」：先亮出清单，规则不动；Esc 收回，面板还开着
    const videoTogether = choicesOf('打开别的内容').getByRole('radio', {
      name: /新增后跟别的一起固定/,
    });
    await videoTogether.click();
    await expect.element(videoTogether).toHaveAttribute('aria-checked', 'true');
    expect(contentTab(runtime, linksTab)?.jump ?? {}).toEqual({});
    await userEvent.keyboard('{Escape}');
    await expect.element(videoTogether).toHaveAttribute('aria-checked', 'false');
    await expect.element(panel).toBeInTheDocument();
  });

  test('选择已有：面板收起、底部出提示条；点空白提示条晃一下不取消，右键、Esc 取消且不出菜单；点一张卡选上，面板回来', async () => {
    const { runtime, links, linksTab } = await renderLinks();
    const note = await placeCard(runtime, NOTE_RECT);
    await openPanel(links);
    const pickText = (): Promise<void> =>
      choicesOf('文本')
        .getByRole('radio', { name: /选择已有/ })
        .click();
    await pickText();
    await expect.element(panel).not.toBeInTheDocument();
    const bar = page.getByRole('status').filter({ hasText: '选一张卡' });
    await expect.element(bar).toMatchTextContent('给 「链接」的「文本」 选一张卡');
    await canvasArea.click({ position: BLANK_SPOT });
    await expect.element(bar).toHaveAttribute('data-nudged', 'true');
    await canvasArea.click({ position: BLANK_SPOT, button: 'right' });
    await expect.element(panel).toBeInTheDocument();
    await expect.element(page.getByRole('menu')).not.toBeInTheDocument();
    await pickText();
    await expect.element(page.getByRole('button', { name: '开进这张卡自己' })).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await expect.element(page.getByRole('button', { name: '开到这张' })).not.toBeInTheDocument();
    await expect.element(panel).toBeInTheDocument();
    expect(contentTab(runtime, linksTab)?.jump ?? {}).toEqual({});
    await pickText();
    await page.getByRole('button', { name: '开到这张' }).click();
    await expect
      .poll(() => contentTab(runtime, linksTab)?.jump)
      .toEqual({ [TEXT]: { target: 'existing', cardId: note } });
    await expect.element(choicesOf('文本')).toMatchTextContent('开进选好的那张卡');
  });

  test('「选择已有」的卡关掉后自动改成「新增后固定」：黄字说明原因；点「知道了」只去掉标记，还开进原来那张卡', async () => {
    const { runtime, links, linksTab } = await renderLinks();
    const note = await placeCard(runtime, NOTE_RECT);
    const canvas = activeCanvasOf(runtime);
    const picked = { [TEXT]: { target: 'existing', cardId: note } } as const;
    await canvas.dispatch('setJumpRules', { rules: { [linksTab]: picked } });
    await canvas.dispatch('closeCard', { cardId: note });
    await open(runtime, linksTab, { kind: TEXT, title: 'a.md' });
    const textRule = () => contentTab(runtime, linksTab)?.jump?.[TEXT];
    await expect.poll(() => textRule()).toMatchObject({ target: 'bound', autoChanged: true });
    const fallback = textRule();
    const group = fallback?.target === 'bound' ? fallback.group : '';
    const pinned = groupCardOf(canvas.getState(), group);
    expect(pinned).toBeDefined();
    await openPanel(links);
    const textChoices = choicesOf('文本');
    await expect.element(textChoices).toMatchTextContent(/已自动改成/);
    await textChoices.getByRole('button', { name: '知道了' }).click();
    await expect.poll(() => textRule()).toEqual({ target: 'bound', group });
    await expect
      .element(textChoices.getByRole('button', { name: '知道了' }))
      .not.toBeInTheDocument();
    await expect
      .element(textChoices.getByRole('radio', { name: /^新增后固定/ }))
      .toHaveAttribute('aria-checked', 'true');
    expect(groupCardOf(canvas.getState(), group)).toBe(pinned);
  });

  test('自动改成「新增后固定」后又勾了一起固定的：点「知道了」只去掉标记，还在原组、还开进原来那张卡', async () => {
    const { runtime, links, linksTab } = await renderLinks();
    const note = await placeCard(runtime, NOTE_RECT);
    const canvas = activeCanvasOf(runtime);
    const picked = { [TEXT]: { target: 'existing', cardId: note } } as const;
    await canvas.dispatch('setJumpRules', { rules: { [linksTab]: picked } });
    await canvas.dispatch('closeCard', { cardId: note });
    await open(runtime, linksTab, { kind: TEXT, title: 'a.md' });
    const ruleOfKind = (kind: string) => contentTab(runtime, linksTab)?.jump?.[kind];
    await expect.poll(() => ruleOfKind(TEXT)).toMatchObject({ target: 'bound', autoChanged: true });
    const fallback = ruleOfKind(TEXT);
    const group = fallback?.target === 'bound' ? fallback.group : '';
    const pinned = groupCardOf(canvas.getState(), group);
    await openPanel(links);
    const textChoices = choicesOf('文本');
    await textChoices.getByRole('radio', { name: /新增后跟别的一起固定/ }).click();
    await textChoices.getByRole('checkbox', { name: /网页/ }).click();
    await expect.poll(() => ruleOfKind(WEB)).toEqual({ target: 'bound', group });
    await textChoices.getByRole('button', { name: '知道了' }).click();
    await expect.poll(() => ruleOfKind(TEXT)).toEqual({ target: 'bound', group });
    expect(ruleOfKind(WEB)).toEqual({ target: 'bound', group });
    expect(groupCardOf(canvas.getState(), group)).toBe(pinned);
    await expect
      .element(textChoices.getByRole('radio', { name: /新增后跟别的一起固定/ }))
      .toHaveAttribute('aria-checked', 'true');
  });

  test('点哪里关：面板里不关；点别的卡的「联动」换成那张卡的；再点一下关；点画布空白关；右键关掉面板、照常出菜单', async () => {
    const { runtime, links } = await renderLinks();
    const note = await placeCard(runtime, NOTE_RECT);
    await openPanel(links);
    await panel.getByText(/在这张卡里点开的东西/).click();
    await expect.element(panel).toBeInTheDocument();
    await linkButtonOf(note).click();
    await expect.element(linkButtonOf(note)).toHaveAttribute('aria-expanded', 'true');
    await expect.element(linkButtonOf(links)).toHaveAttribute('aria-expanded', 'false');
    await expect.element(panel).toMatchTextContent('这张卡不会打开别的东西');
    await linkButtonOf(note).click();
    await expect.element(panel).not.toBeInTheDocument();
    await openPanel(links);
    await canvasArea.click({ position: BLANK_SPOT });
    await expect.element(panel).not.toBeInTheDocument();
    await openPanel(links);
    await canvasArea.click({ position: BLANK_SPOT, button: 'right' });
    await expect.element(panel).not.toBeInTheDocument();
    await expect.element(page.getByRole('menu')).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
  });

  test('「新增后跟别的一起固定」能勾别的卡上的功能（需求 0150）：两张卡的面板显示同一组；打开方写了功能名就用它', async () => {
    const { runtime, links, linksTab } = await renderLinks();
    runtime.components.register(testGallery.component);
    runtime.cardTypes.register(testGallery.cardType);
    const gallery = await placeCard(runtime, NOTE_RECT, testGallery.cardType.id);
    const galleryTab = cardStateOf(runtime, gallery).activeTabId;
    await expect.poll(() => runtime.componentHost.content(galleryTab)?.status).toBe('ready');
    await openPanel(links);
    // 这张卡的在前，别的卡的在后
    const textList = choicesOf('文本');
    const mateNames = textList
      .getByRole('checkbox')
      .elements()
      .map((each) => each.textContent);
    expect(mateNames.at(-1)).toMatch(/相册/);
    await textList.getByRole('checkbox', { name: /相册/ }).click();
    await expect
      .poll(() => contentTab(runtime, galleryTab)?.jump?.[WEB])
      .toEqual({ target: 'bound', group: `${linksTab}#companion` });
    await expect
      .element(textList.getByRole('checkbox', { name: /相册/ }))
      .toHaveAttribute('aria-checked', 'true');
    await linkButtonOf(gallery).click();
    const galleryChoices = choicesOf('点开网页');
    await expect
      .element(galleryChoices.getByRole('radio', { name: /新增后跟别的一起固定/ }))
      .toHaveAttribute('aria-checked', 'true');
    await expect
      .element(galleryChoices.getByRole('checkbox', { name: /链接.*文本/ }))
      .toHaveAttribute('aria-checked', 'true');
    // 在这边去掉「文本」的勾：文本单独一组，相册还跟网页一起
    await galleryChoices.getByRole('checkbox', { name: /链接.*文本/ }).click();
    await expect
      .element(galleryChoices.getByRole('checkbox', { name: /链接.*文本/ }))
      .toHaveAttribute('aria-checked', 'false');
    expect(Object.keys(contentTab(runtime, linksTab)?.jump ?? {})).toEqual([TEXT]);
    await expect
      .element(galleryChoices.getByRole('checkbox', { name: /链接.*网页/ }))
      .toHaveAttribute('aria-checked', 'true');
    expect(panel.element().textContent).not.toContain('openatelier.test/');
  });

  test('整张卡按页签分段：当前页签展开，别的收起、每种功能一行写选的哪一项，点了展开', async () => {
    const { runtime, links, linksTab } = await renderLinks();
    const { tabId } = await addTabOfType(runtime, {
      canvasId: activeCanvasIdOf(runtime),
      cardId: links,
      cardTypeId: testLinks.cardType.id,
    });
    await expect.poll(() => runtime.componentHost.content(tabId)?.status).toBe('ready');
    await openPanel(links);
    await expect.element(panel).toMatchTextContent('这张卡 · 2 个页签');
    const firstHead = panel.getByRole('button', { name: /链接/ }).first();
    await expect.element(firstHead).toHaveAttribute('aria-expanded', 'false');
    const firstSection = panel.element().querySelector(`[data-link-section="${linksTab}"]`);
    expect(firstSection?.textContent).toContain('文本：跟「链接」的「网页」一起固定');
    expect(firstSection?.textContent).toContain('打开别的内容：每次新增');
    expect(panel.element().querySelectorAll('[role="radiogroup"]')).toHaveLength(3);
    await firstHead.click();
    expect(panel.element().querySelectorAll('[role="radiogroup"]')).toHaveLength(6);
  });

  test('页签右键「联动设置…」只管这一个页签：顶上写「这个页签」，一段、不能收起，没改过不出「恢复默认」', async () => {
    const { runtime, links } = await renderLinks();
    const { tabId } = await addTabOfType(runtime, {
      canvasId: activeCanvasIdOf(runtime),
      cardId: links,
      cardTypeId: testLinks.cardType.id,
    });
    await expect.poll(() => runtime.componentHost.content(tabId)?.status).toBe('ready');
    const tabElement = document.querySelector(`[data-tab-id="${tabId}"]`);
    tabElement?.dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, clientX: 50, clientY: 50 }),
    );
    await page.getByRole('menuitem', { name: '联动设置…' }).click();
    await expect.element(panel).toMatchTextContent('这个页签');
    expect(panel.element().querySelectorAll('[data-link-section]')).toHaveLength(1);
    expect(panel.element().querySelectorAll('[aria-expanded]')).toHaveLength(0);
    expect(panel.element().querySelectorAll('[role="radiogroup"]')).toHaveLength(3);
    await expect.element(panel.getByRole('button', { name: '恢复默认' })).not.toBeInTheDocument();
    expect(countOf('[class*="anchorTab"]')).toBe(1);
  });

  test('改过名的页签（需求 0129）：段头写别名，后面灰字写「原名 …」；恢复原名后写回组件名', async () => {
    const { runtime, links, linksTab } = await renderLinks();
    const canvas = activeCanvasOf(runtime);
    await canvas.dispatch('renameTab', { tabId: linksTab, alias: '周报' });
    await openPanel(links);
    const head = (selector: string): string | null | undefined =>
      panel.element().querySelector(`[data-link-section="${linksTab}"] [class*="${selector}"]`)
        ?.textContent;
    expect(head('sectionTitle')).toBe('周报');
    expect(head('sectionKind')).toBe('原名 链接');
    await canvas.dispatch('renameTab', { tabId: linksTab, alias: null });
    await expect.poll(() => head('sectionTitle')).toBe('链接');
    expect(head('sectionKind')).toBeUndefined();
  });

  test('面板在窗口里、锚点下面，尖角对着「联动」按钮；面板开着时连线上不写字', async () => {
    const { runtime, links, linksTab } = await renderLinks();
    await open(runtime, linksTab, { kind: TEXT, title: 'a.md' });
    await linkButtonOf(links).hover();
    await expect.poll(() => countOf('[class*="_label_"]')).toBeGreaterThan(0);
    await linkButtonOf(links).click();
    await expect.element(panel).toHaveAttribute('data-vertical', 'below');
    const box = panel.element().getBoundingClientRect();
    const button = linkButtonOf(links).element().getBoundingClientRect();
    expect(box.left).toBeGreaterThanOrEqual(8);
    expect(box.right).toBeLessThanOrEqual(window.innerWidth - 8);
    expect(box.top).toBeGreaterThan(button.bottom);
    // 尖角落在按钮的左右范围里（按钮太靠面板边时停在离边 16 像素，不一定正对中间）
    const beakX = Number.parseFloat(getComputedStyle(panel.element()).getPropertyValue('--beak-x'));
    expect(box.left + beakX).toBeGreaterThan(button.left);
    expect(box.left + beakX).toBeLessThan(button.right);
    expect(countOf('[class*="_label_"]')).toBe(0);
    expect(countOf(`[data-link-from="${linksTab}"]`)).toBe(1);
    // 鼠标别停在「联动」按钮的位置上：下一条用例的卡会长在同一个地方，算成停在按钮上
    await canvasArea.hover({ position: BLANK_SPOT });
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

  test('连到滚出去没画出来的卡（藏着的）：线照样连过去，按它在画布上的位置算（需求 0023、0193）', async () => {
    const { runtime, links, linksTab } = await renderLinks();
    await open(runtime, linksTab, { kind: TEXT, title: 'a.md' });
    const bound = companionCardOf(runtime, linksTab);
    if (bound === undefined) {
      throw new Error('没有开出联动的卡');
    }
    const boundCard = cardStateOf(runtime, bound);
    await activeCanvasOf(runtime).dispatch('moveCard', {
      cardId: bound,
      rect: { ...boundCard.rect, x: FAR_AWAY_X },
    });
    // 挪出去的卡先藏着、不画（需求 0193）：线照样按它在画布上的位置连
    await expect
      .poll(() => document.querySelector(`[data-card-id="${bound}"][data-parked="true"]`))
      .not.toBeNull();
    await cardLocator(links).getByRole('button', { name: '联动', exact: true }).hover();
    const line = `[data-link-from="${linksTab}"][data-link-to="${bound}"]`;
    await expect.poll(() => document.querySelector(line)).not.toBeNull();
    // 箭头尖落在按模型位置和此刻镜头算出来的那张卡的左边上（线从左边连过去）
    const tip = arrowTipOf(line);
    const camera = cameraOnScreen();
    const left = (FAR_AWAY_X - camera.x) * camera.zoom;
    const top = (boundCard.rect.y - camera.y) * camera.zoom;
    const bottom = top + boundCard.rect.h * camera.zoom;
    expect(tip.x).toBeCloseTo(left, 0);
    expect(tip.y).toBeGreaterThanOrEqual(top);
    expect(tip.y).toBeLessThanOrEqual(bottom);
  });

  test('线的起点在藏着的卡里：不量它里面的页签，起点的小点不画，线照样从卡框连出去（需求 0193）', async () => {
    const { runtime, links, linksTab } = await renderLinks();
    await open(runtime, linksTab, { kind: TEXT, title: 'a.md' });
    const bound = companionCardOf(runtime, linksTab);
    if (bound === undefined) {
      throw new Error('没有开出联动的卡');
    }
    const linksCard = cardStateOf(runtime, links);
    await activeCanvasOf(runtime).dispatch('moveCard', {
      cardId: links,
      rect: { ...linksCard.rect, x: FAR_AWAY_X },
    });
    await expect
      .poll(() => document.querySelector(`[data-card-id="${links}"][data-parked="true"]`))
      .not.toBeNull();
    // 按住 ⌥ 把所有的线都画出来
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt' }));
    const line = `[data-link-from="${linksTab}"][data-link-to="${bound}"]`;
    await expect.poll(() => document.querySelector(line)).not.toBeNull();
    expect(document.querySelector(`[data-link-source="${linksTab}"]`)).toBeNull();
    window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Alt' }));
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
    await activeCanvasOf(runtime).dispatch('moveCard', {
      cardId: bound,
      rect: { ...boundCard.rect, x: FAR_AWAY_X },
    });
    // 挪出去的卡先藏着、不画（需求 0193）：线照样按它在画布上的位置连
    await expect
      .poll(() => document.querySelector(`[data-card-id="${bound}"][data-parked="true"]`))
      .not.toBeNull();
    const content = runtime.componentHost.content(linksTab);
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

  test('从一张卡里开的新卡放在它右边、顶边对齐，隔一个缝（需求 0190）', async () => {
    const { runtime, linksTab } = await renderLinks();
    await open(runtime, linksTab, { kind: TEXT, title: 'a.md' });
    const bound = companionCardOf(runtime, linksTab);
    if (bound === undefined) {
      throw new Error('没有开出联动的卡');
    }
    expect(cardStateOf(runtime, bound).rect).toMatchObject({
      x: LINKS_RECT.x + LINKS_RECT.w + CARD_GAP,
      y: LINKS_RECT.y,
    });
  });

  test('不是用户亲手开的、新卡不在眼前：镜头不动，画布边上朝它出小胶囊；点胶囊镜头飞过去、胶囊没了（需求 0190）', async () => {
    const { runtime, linksTab } = await renderLinks();
    const away = { x: -3000, y: 0, zoom: 1 };
    await activeCanvasOf(runtime).dispatch('setCamera', { camera: away });
    await expect.poll(() => cameraOnScreen()).toEqual(away);
    await open(runtime, linksTab, { kind: TEXT, title: 'a.md' });
    const bound = companionCardOf(runtime, linksTab);
    const beacon = page.getByRole('button', { name: /新开了「a\.md」/u });
    await expect.element(beacon).toBeVisible();
    expect(cameraOnScreen()).toEqual(away);
    // 胶囊在画布区右边，朝着那张卡
    const box = canvasArea.element().getBoundingClientRect();
    const pill = beacon.element().getBoundingClientRect();
    expect(pill.right).toBeGreaterThan(box.left + box.width / 2);
    await beacon.click();
    await expect
      .poll(() => document.querySelector(`[data-card-id="${String(bound)}"]`))
      .not.toBeNull();
    await expect.poll(() => cameraOnScreen().x).toBeGreaterThan(away.x);
    await expect.element(beacon).not.toBeInTheDocument();
  });

  test('⌘\\ 把浮岛收成圆点时胶囊一起藏起来，展开回来又在（需求 0195）', async () => {
    const { runtime, linksTab } = await renderLinks();
    const away = { x: -3000, y: 0, zoom: 1 };
    await activeCanvasOf(runtime).dispatch('setCamera', { camera: away });
    await expect.poll(() => cameraOnScreen()).toEqual(away);
    await open(runtime, linksTab, { kind: TEXT, title: 'a.md' });
    const beacon = page.getByRole('button', { name: /新开了「a\.md」/u });
    await expect.element(beacon).toBeVisible();
    await userEvent.keyboard('{Meta>}{Backslash}{/Meta}');
    await expect.element(beacon).not.toBeInTheDocument();
    await userEvent.keyboard('{Meta>}{Backslash}{/Meta}');
    await expect.element(beacon).toBeVisible();
  });

  test('Mac 客户端有红绿灯时，朝上的胶囊停在红绿灯那一条下面（需求 0197）', async () => {
    stubDesktopWindow();
    const { runtime, linksTab } = await renderLinks();
    const below = { x: 0, y: 3000, zoom: 1 };
    await activeCanvasOf(runtime).dispatch('setCamera', { camera: below });
    await expect.poll(() => cameraOnScreen()).toEqual(below);
    await open(runtime, linksTab, { kind: TEXT, title: 'a.md' });
    const beacon = page.getByRole('button', { name: /新开了「a\.md」/u });
    await expect.element(beacon).toBeVisible();
    expect(beacon.element().getBoundingClientRect().top).toBeGreaterThanOrEqual(TRAFFIC_BAND);
  });

  test('落在不在前台的画布上：那边不出胶囊；切回那张画布、新卡不在眼前时才出（需求 0190）', async () => {
    const { runtime, linksTab } = await renderLinks();
    const linksCanvasId = activeCanvasIdOf(runtime);
    const away = { x: -3000, y: 0, zoom: 1 };
    await activeCanvasOf(runtime).dispatch('setCamera', { camera: away });
    await expect.poll(() => cameraOnScreen()).toEqual(away);
    await runtime.canvasList.dispatch('createCanvas', { name: '画布 2', icon: 'house' });
    await open(runtime, linksTab, { kind: TEXT, title: 'a.md' });
    const beacon = page.getByRole('button', { name: /新开了「a\.md」/u });
    // 开出来的卡在链接卡那张画布上
    await expect.poll(() => runtime.canvas(linksCanvasId)?.getState().cards.length).toBe(2);
    expect(document.querySelector('[data-edge-beacon]')).toBeNull();
    await runtime.canvasList.dispatch('activateCanvas', { canvasId: linksCanvasId });
    await expect.element(beacon).toBeVisible();
    expect(cameraOnScreen()).toEqual(away);
  });

  test('胶囊最多摆 5 个，再多的收成「还有 N 个」（需求 0190）', async () => {
    const { runtime, linksTab } = await renderLinks();
    // 链接卡开视频是「每次新开」：只在这条里登记能显示视频的卡
    const testVideo = pageCard('video-page', { title: '视频', kind: VIDEO });
    runtime.components.register(testVideo.component);
    runtime.cardTypes.register(testVideo.cardType);
    const away = { x: -3000, y: 0, zoom: 1 };
    await activeCanvasOf(runtime).dispatch('setCamera', { camera: away });
    await expect.poll(() => cameraOnScreen()).toEqual(away);
    for (let index = 1; index <= 7; index += 1) {
      await open(runtime, linksTab, { kind: VIDEO, title: `第 ${String(index)} 段` });
    }
    await expect.poll(() => activeCanvasOf(runtime).getState().cards.length).toBe(8);
    await expect.poll(() => document.querySelectorAll('[data-edge-beacon]').length).toBe(5);
    await expect.element(page.getByText('还有 2 个')).toBeVisible();
  });

  test('目标卡露出来一大半，胶囊自己撤掉，镜头不动（需求 0190）', async () => {
    const { runtime, linksTab } = await renderLinks();
    const away = { x: -3000, y: 0, zoom: 1 };
    const canvas = activeCanvasOf(runtime);
    await canvas.dispatch('setCamera', { camera: away });
    await expect.poll(() => cameraOnScreen()).toEqual(away);
    await open(runtime, linksTab, { kind: TEXT, title: 'a.md' });
    const beacon = page.getByRole('button', { name: /新开了「a\.md」/u });
    await expect.element(beacon).toBeVisible();
    const home = { x: 0, y: 0, zoom: 1 };
    await canvas.dispatch('setCamera', { camera: home });
    await expect.element(beacon).not.toBeInTheDocument();
    expect(cameraOnScreen()).toEqual(home);
  });

  test('胶囊画出来 14 秒后撤掉，差一点还在（需求 0190）', async () => {
    const { runtime, linksTab } = await renderLinks();
    const away = { x: -3000, y: 0, zoom: 1 };
    await activeCanvasOf(runtime).dispatch('setCamera', { camera: away });
    await expect.poll(() => cameraOnScreen()).toEqual(away);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    try {
      await open(runtime, linksTab, { kind: TEXT, title: 'a.md' });
      for (let frame = 0; frame < 60 && !isBeaconShown(); frame += 1) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
      }
      expect(isBeaconShown()).toBe(true);
      vi.advanceTimersByTime(13_900);
      await new Promise((resolve) => requestAnimationFrame(resolve));
      expect(isBeaconShown()).toBe(true);
      vi.advanceTimersByTime(200);
      for (let frame = 0; frame < 60 && isBeaconShown(); frame += 1) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
      }
      expect(isBeaconShown()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  test('后台投进一张已有的卡（选择已有）：胶囊写「打开了」，不写「新开了」（需求 0190 复审建议）', async () => {
    const { runtime, linksTab } = await renderLinks();
    const note = await placeCard(runtime, NOTE_RECT);
    const canvas = activeCanvasOf(runtime);
    const picked = { [TEXT]: { target: 'existing', cardId: note } } as const;
    await canvas.dispatch('setJumpRules', { rules: { [linksTab]: picked } });
    const away = { x: -3000, y: 0, zoom: 1 };
    await canvas.dispatch('setCamera', { camera: away });
    await expect.poll(() => cameraOnScreen()).toEqual(away);
    await open(runtime, linksTab, { kind: TEXT, title: 'a.md' });
    await expect.element(page.getByRole('button', { name: /打开了「a\.md」/u })).toBeVisible();
    expect(page.getByRole('button', { name: /新开了/u }).elements()).toHaveLength(0);
  });

  test('浮岛收成圆点时来的胶囊：先不算 14 秒，展开以后才画出来、才开始算（需求 0190 复审建议）', async () => {
    const { runtime, linksTab } = await renderLinks();
    const away = { x: -3000, y: 0, zoom: 1 };
    await activeCanvasOf(runtime).dispatch('setCamera', { camera: away });
    await expect.poll(() => cameraOnScreen()).toEqual(away);
    await userEvent.keyboard(HIDE_OVERLAYS);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    try {
      await open(runtime, linksTab, { kind: TEXT, title: 'a.md' });
      await nextFrames(10);
      expect(isBeaconShown()).toBe(false);
      vi.advanceTimersByTime(15_000);
      await nextFrames(2);
    } finally {
      vi.useRealTimers();
    }
    await userEvent.keyboard(HIDE_OVERLAYS);
    await expect.poll(isBeaconShown).toBe(true);
  });

  test('开着设置时来的胶囊：设置盖着时先不算 14 秒，关上设置才画出来（需求 0190 复审建议）', async () => {
    const { runtime, linksTab } = await renderLinks();
    const settings = provideTestSettings(runtime);
    const away = { x: -3000, y: 0, zoom: 1 };
    await activeCanvasOf(runtime).dispatch('setCamera', { camera: away });
    await expect.poll(() => cameraOnScreen()).toEqual(away);
    settings.toggle();
    await expect.element(page.getByRole('region', { name: '设置' })).toBeVisible();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    try {
      await open(runtime, linksTab, { kind: TEXT, title: 'a.md' });
      await nextFrames(10);
      vi.advanceTimersByTime(15_000);
      await nextFrames(2);
    } finally {
      vi.useRealTimers();
    }
    settings.toggle();
    await expect.poll(isBeaconShown).toBe(true);
  });

  test('用户亲手点开的、新卡不在眼前：镜头飞过去，不出胶囊（需求 0190）', async () => {
    const { runtime, linksTab } = await renderLinks();
    const away = { x: -3000, y: 0, zoom: 1 };
    await activeCanvasOf(runtime).dispatch('setCamera', { camera: away });
    await expect.poll(() => cameraOnScreen()).toEqual(away);
    await asUserGesture(() => open(runtime, linksTab, { kind: TEXT, title: 'a.md' }));
    const bound = companionCardOf(runtime, linksTab);
    await expect
      .poll(() => document.querySelector(`[data-card-id="${String(bound)}"]`))
      .not.toBeNull();
    await expect.poll(() => cameraOnScreen().x).toBeGreaterThan(away.x);
    expect(document.querySelector('[data-edge-beacon]')).toBeNull();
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

  test('⇧⌘W 关有联动的卡，跟点标题栏 × 一样先提示，点了才关（需求 0198）', async () => {
    const { runtime, linksTab } = await renderLinks();
    await open(runtime, linksTab, { kind: TEXT, title: 'a.md' });
    const bound = companionCardOf(runtime, linksTab);
    if (bound === undefined) {
      throw new Error('文本没有开到固定的卡里');
    }
    await userEvent.click(cardLocator(bound));
    await userEvent.keyboard('{Meta>}{Shift>}w{/Shift}{/Meta}');
    const dialog = page.getByRole('alertdialog');
    await expect.element(dialog).toMatchTextContent('被这些关联');
    expect(activeCanvasOf(runtime).getState().cards).toHaveLength(2);
    await dialog.getByRole('button', { name: '仍然关掉' }).click();
    await expect.poll(() => activeCanvasOf(runtime).getState().cards).toHaveLength(1);
  });

  test('落在不在前台的画布上：浮岛的画布按钮上有提示点，切过去就消失（需求 0196）', async () => {
    const { runtime, linksTab } = await renderLinks();
    const firstCanvasId = activeCanvasIdOf(runtime);
    const otherCanvasId = await addIdleCanvas(runtime, { name: '画布 2', icon: 'house' });
    await runtime.canvasList.dispatch('activateCanvas', { canvasId: otherCanvasId });
    await open(runtime, linksTab, { kind: WEB, title: 'b.html' });
    await expect.poll(() => document.querySelector('[data-canvas-hint-elsewhere]')).not.toBeNull();
    await runtime.canvasList.dispatch('activateCanvas', { canvasId: firstCanvasId });
    await expect.poll(() => document.querySelector('[data-canvas-hint-elsewhere]')).toBeNull();
  });
});
