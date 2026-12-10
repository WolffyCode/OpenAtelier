import { expect, type Locator, type Page } from '@playwright/test';
import type { TestTabSnapshot } from '@openatelier/testkit';
import { installPointerLog, SyncedMouse } from './synced-mouse.ts';

type CanvasListSnapshot = ReturnType<NonNullable<typeof globalThis.openatelierTest>['canvasList']>;
type CanvasSnapshot = NonNullable<
  ReturnType<NonNullable<typeof globalThis.openatelierTest>['canvas']>
>;

type JumpFeatureSnapshot = NonNullable<
  ReturnType<NonNullable<typeof globalThis.openatelierTest>['jumpFeatures']>
>[number];

/** 模型里的一张卡。 */
type CardSnapshot = CanvasSnapshot['cards'][number];

/** 世界里的一块矩形（100% 缩放时的像素，需求 0186）。 */
export type WorldRect = CardSnapshot['rect'];

/** 镜头：画布区左上角对着世界里哪一点、缩放多少。 */
export type Camera = CanvasSnapshot['camera'];

/** 界面上一张卡此刻的样子：还在不在过渡里、卡框在哪。 */
interface CardFrameSnapshot {
  readonly id: string;
  readonly isMoving: boolean;
  readonly box: Box;
}

/** 屏幕上的一点。 */
export interface Point {
  readonly x: number;
  readonly y: number;
}

/** 屏幕上的一个框。 */
export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** 卡片之间、新卡离视口边的间距（像素），跟 client-core 的 CARD_GAP 一样。 */
export const CARD_GAP = 12;
/** 镜头跟到一张卡时它四周留的屏幕像素，跟 `canvas/reveal-card.ts` 的一样（需求 0190）。 */
export const REVEAL_MARGIN = 28;
/** 一屏多少列、多少行：插件给的格子按「画布区宽 / 32、高 / 16」换成像素（需求 0186）。 */
const VISIBLE_COLS = 32;
const GRID_ROWS = 16;
const TAB_LOADING: TestTabSnapshot['status'] = 'loading';
// 按下后要挪过 4 像素拖动才算开始
const DRAG_START_PX = 6;
// 标题栏上留给按住拖动的那一点，离页签条右边这么远
const GRAB_PAST_STRIP_PX = 6;
// 从世界层的 transform 换回镜头时先留 6 位有效数字、再取到小数点后 6 位：WebKit 的 transform 矩阵按单精度存，
// 只有约 7 位有效数字，镜头 57 读回来是 56.99999x，光按小数点后几位取对不上；0 附近的误差（1e-14）要靠后一步抹掉
const CAMERA_PRECISION = { digits: 6, decimals: 1e6 } as const;
// 浏览器把元素摆在小数像素上、WebKit 把指针坐标截成整数：量出来的框、跟着指针算出的位置都可能差一个多像素
const BOX_TOLERANCE_PX = 1.5;
// 中文环境下的文案：本文件的帮手都在中文环境里用
const NEW_CARD = '新增卡片';
const NEW_TAB = '新增页签';
const MORE_ACTIONS = '更多';
const CARD_TYPE_GRID = '选一种卡片';
const BLANK_TAB = 'blank';

/**
 * 点卡片里的东西（标题栏按钮、页签、内容里的按钮和输入框）一律带上它：Playwright 照样等元素停稳再点，
 * 只是不替用户滚动。不带的话，Playwright 重试时会调 scrollIntoView，把卡里能滚的地方滚走，
 * 后面按位置算的屏幕坐标就全错了。
 */
export const WITHOUT_SCROLLING = { scroll: 'none' } as const;

/**
 * 点一个可能在滚动区外面的东西：先只把它滚进它所在的滚动区（`block: 'nearest'`，已经看得见就一点不动；
 * 所在的卡整张在画布视口里时也不会滚画布），再不滚动地点。卡里、设置里的行跟着界面字号变高（需求 0103），
 * 用例不能假设某一行在窗口里看得见。
 */
export async function clickInView(locator: Locator): Promise<void> {
  await locator.evaluate((element) => element.scrollIntoView({ block: 'nearest' }));
  await locator.click(WITHOUT_SCROLLING);
}

// 元素自己、或者它所在的卡还有没播完的过渡时，量到的是半路上的位置
function isMoving(locator: Locator): Promise<boolean> {
  return locator.evaluate((element) =>
    [element, element.closest('[data-card-id]')].some(
      (each) =>
        each !== null &&
        each.getAnimations().some((animation) => animation.playState === 'running'),
    ),
  );
}

function rectsOverlap(first: WorldRect, second: WorldRect): boolean {
  const isApartHorizontally = first.x + first.w <= second.x || second.x + second.w <= first.x;
  const isApartVertically = first.y + first.h <= second.y || second.y + second.h <= first.y;
  return !isApartHorizontally && !isApartVertically;
}

/** 新建卡片的结果。 */
export interface CreatedCard {
  readonly cardId: string;
  readonly tabId: string;
}

/** 卡片夹具的卡片类型 id。 */
export const CARDS = {
  note: 'alice.test-cards/note',
  counter: 'alice.test-cards/counter',
  faulty: 'alice.test-cards/faulty',
  broken: 'alice.test-cards/broken',
  links: 'alice.test-cards/links',
  textPage: 'alice.test-cards/text-page',
  webPage: 'alice.test-cards/web-page',
} as const;

/**
 * 空白页签的宫格里列出的卡片类型的名字（中文），按卡片类型 id 排序：卡片夹具（alice.），agent对话树插件的 agent对话树，
 * agent对话框插件的 agent对话框，目录树插件的目录树。
 */
export const CARD_GRID_NAMES = [
  '建不起来的卡',
  '计数器',
  '出错卡',
  '链接',
  '便签',
  '文本',
  '网页',
  'agent对话树',
  'agent对话框',
  '目录树',
] as const;

/** 模型里的位置跟期望的差不到一个多像素（拖动、右键算出来的位置跟着指针，指针坐标可能被取整）。 */
export function expectRectNear(actual: WorldRect, expected: WorldRect): void {
  const gaps = [
    actual.x - expected.x,
    actual.y - expected.y,
    actual.w - expected.w,
    actual.h - expected.h,
  ].map((gap) => Math.abs(gap));
  const isNear = gaps.every((gap) => gap < BOX_TOLERANCE_PX);
  expect(isNear, `位置 ${JSON.stringify(actual)}，应该是 ${JSON.stringify(expected)}`).toBe(true);
}

/** 世界里的一点此刻在屏幕上的哪儿：画布区左上角加上（点 − 镜头）× 缩放。跟 client-core 的 screenPointOf 同一条公式。 */
function onScreen(area: Box, camera: Camera, point: { x: number; y: number }): Point {
  return {
    x: area.x + (point.x - camera.x) * camera.zoom,
    y: area.y + (point.y - camera.y) * camera.zoom,
  };
}

/**
 * 端到端测试操作工作台的入口：打开测试构建的页面，经测试钩子读模型状态、摆卡片，
 * 再从界面核对。按中文名字找的定位（画布区、卡片按钮）只在中文页面里能用；量网格的方法不看语言。
 */
export class WorkbenchPage {
  readonly page: Page;
  /** 按坐标操作鼠标一律用它，不直接用 `page.mouse`：每发一个事件都等页面收到了再发下一个，见 synced-mouse.ts。 */
  readonly mouse: SyncedMouse;

  constructor(page: Page) {
    this.page = page;
    this.mouse = new SyncedMouse(page);
  }

  /**
   * 打开工作台。默认当系统开了「减少动态效果」（`motion: 'reduced'`）：新卡出现只淡入、不缩放，量位置、拿位置去拖的测试
   * 不会量到缩着的卡（需求 0218）；专门测动画的用例给 `full`。
   */
  async open(options: { readonly motion?: 'reduced' | 'full' } = {}): Promise<void> {
    const isReduced = (options.motion ?? 'reduced') === 'reduced';
    await this.page.emulateMedia({ reducedMotion: isReduced ? 'reduce' : 'no-preference' });
    await installPointerLog(this.page);
    await this.page.goto('/');
    await expect(this.page.locator('body')).toHaveAttribute('data-ready', 'true');
  }

  // page.evaluate 的回调会被序列化到页面里执行，只能用页面上的东西，不能引用这个文件里的函数

  canvasList(): Promise<CanvasListSnapshot> {
    return this.page.evaluate(() => {
      const hook = globalThis.openatelierTest;
      if (hook === undefined) {
        throw new Error('页面上没有测试钩子：要跑测试构建');
      }
      return hook.canvasList();
    });
  }

  async canvas(canvasId?: string): Promise<CanvasSnapshot> {
    const canvas = await this.page.evaluate(
      (id) => globalThis.openatelierTest?.canvas(id),
      canvasId,
    );
    if (canvas === undefined) {
      throw new Error('画布还没打开，或者页面上没有测试钩子');
    }
    return canvas;
  }

  /** 画布上每个页签的每种场景现在怎么跳、开到哪张卡（需求 0150）。 */
  async jumpFeatures(): Promise<JumpFeatureSnapshot[]> {
    const features = await this.page.evaluate(() => globalThis.openatelierTest?.jumpFeatures());
    if (features === undefined) {
      throw new Error('画布还没打开，或者页面上没有测试钩子');
    }
    return features;
  }

  /** 用卡片类型建一张卡：给了 `at`（世界坐标）左上角就在那里，被占了在附近找空位；不给就在眼前找空位。 */
  async createCard(cardTypeId: string, at?: { x: number; y: number }): Promise<CreatedCard> {
    const created = await this.page.evaluate(
      ([type, point]) => globalThis.openatelierTest?.createCard(type, point),
      [cardTypeId, at] as const,
    );
    if (created === undefined) {
      throw new Error('页面上没有测试钩子：要跑测试构建');
    }
    return created;
  }

  dispatchCanvas(command: string, input: unknown): Promise<unknown> {
    return this.page.evaluate(
      ([name, value]) => globalThis.openatelierTest?.dispatchCanvas(name, value),
      [command, input] as const,
    );
  }

  dispatchCanvasList(command: string, input: unknown): Promise<unknown> {
    return this.page.evaluate(
      ([name, value]) => globalThis.openatelierTest?.dispatchCanvasList(name, value),
      [command, input] as const,
    );
  }

  dispatchTab(tabId: string, command: string, input: unknown): Promise<unknown> {
    return this.page.evaluate(
      ([id, name, value]) => globalThis.openatelierTest?.dispatchTab(id, name, value),
      [tabId, command, input] as const,
    );
  }

  tab(tabId: string): Promise<TestTabSnapshot | undefined> {
    return this.page.evaluate((id) => globalThis.openatelierTest?.tab(id), tabId);
  }

  errors(): Promise<string[]> {
    return this.page.evaluate(() => globalThis.openatelierTest?.errors() ?? []);
  }

  /** 画布区。 */
  get canvasArea(): Locator {
    return this.page.getByRole('region', { name: '画布' });
  }

  /** 某张卡。 */
  card(cardId: string): Locator {
    return this.page.locator(`[data-card-id="${cardId}"]`);
  }

  /** 某张卡的标题栏。 */
  header(cardId: string): Locator {
    return this.page.locator(`[data-card-header="${cardId}"]`);
  }

  /** 某个页签（卡里有两个以上页签时才有页签条）。 */
  tabButton(tabId: string): Locator {
    return this.page.locator(`[data-tab-id="${tabId}"]`);
  }

  // 不按名字找画布区：英文页面里它叫 Canvas
  private get areaElement(): Locator {
    return this.page.locator('[data-canvas-area]');
  }

  /** 一格多大（像素）：插件给的格子按它换成像素，按此刻画布区的大小算。 */
  async cellSize(): Promise<{ colPx: number; rowPx: number }> {
    const area = await this.areaBox();
    return {
      colPx: (area.width - CARD_GAP) / VISIBLE_COLS,
      rowPx: (area.height - CARD_GAP) / GRID_ROWS,
    };
  }

  /** 插件给的格子大小换成卡片的像素大小：每格一份，扣掉一个缝。 */
  async pixelSizeOf(size: { w: number; h: number }): Promise<{ w: number; h: number }> {
    const { colPx, rowPx } = await this.cellSize();
    return { w: size.w * colPx - CARD_GAP, h: size.h * rowPx - CARD_GAP };
  }

  /** 界面上此刻的镜头：从世界层的 transform 换回来（模型里记的镜头停下 220 毫秒才写）。 */
  camera(): Promise<Camera> {
    return this.page.locator('[data-canvas-world]').evaluate((world, { digits, decimals }) => {
      const matrix = new DOMMatrix(getComputedStyle(world).transform);
      // 换回来有浮点误差（57 变成 56.99999999999999，WebKit 是 56.99999x）；加 0 把 -0 变成 0
      const round = (value: number): number =>
        Math.round(Number(value.toPrecision(digits)) * decimals) / decimals + 0;
      return { x: round(-matrix.e / matrix.a), y: round(-matrix.f / matrix.a), zoom: matrix.a };
    }, CAMERA_PRECISION);
  }

  /** 把镜头挪到 `camera`，等界面跟过去。 */
  async setCamera(camera: Camera): Promise<void> {
    await this.dispatchCanvas('setCamera', { camera });
    await expect.poll(() => this.camera()).toEqual(camera);
  }

  /** 世界里的一点此刻在屏幕上的哪儿（按界面上的镜头算）。 */
  async screenPointOf(point: { x: number; y: number }): Promise<Point> {
    const [area, camera] = await Promise.all([this.areaBox(), this.camera()]);
    return onScreen(area, camera, point);
  }

  /** 一张卡在模型里的样子。 */
  async cardState(cardId: string): Promise<CardSnapshot> {
    const card = (await this.canvas()).cards.find((each) => each.id === cardId);
    if (card === undefined) {
      throw new Error(`画布上没有卡片 ${cardId}`);
    }
    return card;
  }

  /** 一张卡在世界里占的那一块。 */
  async rectOf(cardId: string): Promise<WorldRect> {
    return (await this.cardState(cardId)).rect;
  }

  /** 一张卡里各页签的 id，按页签条上的顺序。 */
  async tabIdsOf(cardId: string): Promise<string[]> {
    return (await this.cardState(cardId)).tabs.map((tab) => tab.id);
  }

  /** 页签在哪张卡里；不在当前画布上时是 `undefined`。 */
  async cardIdOfTab(tabId: string): Promise<string | undefined> {
    const { cards } = await this.canvas();
    return cards.find((card) => card.tabs.some((tab) => tab.id === tabId))?.id;
  }

  /**
   * 在世界里的给定位置摆一张卡：先用测试钩子建卡（它自己找空位），再用 moveCard 把它放到位，
   * 等界面画出来、页签的内容建好。只动这一张，叠在别的卡上也行。
   */
  async placeCard(cardTypeId: string, rect: WorldRect): Promise<CreatedCard> {
    const card = await this.createCard(cardTypeId);
    await this.dispatchCanvas('moveCard', { cardId: card.cardId, rect });
    await this.expectCardAt(card.cardId, rect);
    await this.expectTabSettled(card.tabId);
    return card;
  }

  /**
   * 在离眼前很远的地方摆一张卡（视口四周外扩 1/4 屏以外）：画布不画它（需求 0023）。它先在眼前建好、再挪过去，
   * 所以挪过去以后是藏着的（还挂着、不画，需求 0193）；只等模型里摆好、页签的内容建好。
   */
  async placeFarCard(cardTypeId: string, rect: WorldRect): Promise<CreatedCard> {
    const card = await this.createCard(cardTypeId);
    await this.dispatchCanvas('moveCard', { cardId: card.cardId, rect });
    await expect.poll(() => this.rectOf(card.cardId)).toEqual(rect);
    await expect(this.card(card.cardId)).toHaveAttribute('data-parked', 'true');
    await this.expectTabSettled(card.tabId);
    return card;
  }

  /** 用测试钩子在卡里加一个页签（组件 id 跟卡片夹具的卡片类型 id 一样），等它的内容建好，返回新页签的 id。 */
  async addTab(cardId: string, component: string): Promise<string> {
    await this.dispatchCanvas('addTab', {
      cardId,
      tab: { kind: 'content', component, params: {} },
    });
    const { activeTabId } = await this.cardState(cardId);
    await this.expectTabSettled(activeTabId);
    return activeTabId;
  }

  // 页签的内容建好之前，页签条上先显示卡片类型的名字，建好后换成内容给的标题（计数器从「计数器」变成「0」），
  // 页签条会变宽变窄；等它建好（或者建失败）再量页签的位置
  private async expectTabSettled(tabId: string): Promise<void> {
    const isSettled = async (): Promise<boolean> => {
      const status = (await this.tab(tabId))?.status;
      return status !== undefined && status !== TAB_LOADING;
    };
    await expect.poll(isSettled, { message: `页签 ${tabId} 的内容一直没建好` }).toBe(true);
  }

  /** 卡里每个页签显示的组件 id；空白页签写成 `blank`。 */
  async componentsOf(cardId: string): Promise<string[]> {
    return (await this.cardState(cardId)).tabs.map((tab) =>
      tab.kind === 'content' ? tab.component : BLANK_TAB,
    );
  }

  /** 卡里当前那个空白页签的宫格。 */
  cardTypeGrid(cardId: string): Locator {
    return this.card(cardId).getByRole('group', { name: CARD_TYPE_GRID });
  }

  /**
   * 点宫格里的一格。卡片类型多、卡又小时宫格竖着滚（需求 0130）：那一格在宫格下面看不见，就先像用户滚滚轮那样
   * 只把宫格自己滚到它那里（改宫格的 scrollTop），不碰画布，也不靠 Playwright 自动滚进视野。
   */
  async clickGridTile(tile: Locator): Promise<void> {
    await tile.evaluate((element) => {
      const scroller = element.parentElement?.parentElement;
      if (!(scroller instanceof HTMLElement)) {
        throw new Error('宫格外面没有滚动的那一层');
      }
      const tileBox = element.getBoundingClientRect();
      const scrollerBox = scroller.getBoundingClientRect();
      if (tileBox.bottom > scrollerBox.bottom) {
        scroller.scrollTop += tileBox.bottom - scrollerBox.bottom;
      }
      if (tileBox.top < scrollerBox.top) {
        scroller.scrollTop -= scrollerBox.top - tileBox.top;
      }
    });
    await tile.click(WITHOUT_SCROLLING);
  }

  /** 在卡里当前那个空白页签的宫格上点一种卡片，等这个页签变成那种卡片、内容建好。 */
  async chooseCardType(cardId: string, cardTypeName: string): Promise<void> {
    const { activeTabId } = await this.cardState(cardId);
    await this.clickGridTile(
      this.cardTypeGrid(cardId).getByRole('button', { name: cardTypeName, exact: true }),
    );
    await expect
      .poll(async () => (await this.cardState(cardId)).tabs.find((tab) => tab.id === activeTabId))
      .toMatchObject({ kind: 'content' });
    // 换成内容页签以后才有内容状态；空白页签没有，不能等它
    await this.expectTabSettled(activeTabId);
  }

  /** 点卡片标题栏上的「新增页签」，再在宫格里选一种卡片；返回新页签的 id。 */
  async addTabByButton(cardId: string, cardTypeName: string): Promise<string> {
    const tabCount = (await this.tabIdsOf(cardId)).length;
    await this.cardButton(cardId, NEW_TAB).click(WITHOUT_SCROLLING);
    await expect.poll(async () => (await this.tabIdsOf(cardId)).length).toBe(tabCount + 1);
    const { activeTabId } = await this.cardState(cardId);
    await this.chooseCardType(cardId, cardTypeName);
    return activeTabId;
  }

  /** 页签模型的状态；模型没建好时是 `undefined`。 */
  async tabState(tabId: string): Promise<unknown> {
    return (await this.tab(tabId))?.state;
  }

  /** 页签的模型是不是活动的（没暂停）。 */
  async isTabActive(tabId: string): Promise<boolean> {
    return (await this.tab(tabId))?.isActive ?? false;
  }

  /**
   * 聚焦一个元素，但不滚动画布；之后用 `page.keyboard` 按键、输入。Playwright 的 fill、press、focus 聚焦时调的是
   * 不带 preventScroll 的 focus()，元素没整个露在视口里时浏览器会把画布滚过去，所以端到端里不直接用它们。
   */
  async focusWithoutScrolling(target: Locator): Promise<void> {
    await expect(target).toBeVisible();
    await target.evaluate((element) => {
      if (element instanceof HTMLElement) {
        element.focus({ preventScroll: true });
      }
    });
  }

  /** 把输入框里的内容换成 `text`，不滚动画布：先不滚动地聚焦、全选，再像打字一样输入。 */
  async fillWithoutScrolling(field: Locator, text: string): Promise<void> {
    await expect(field).toBeEditable();
    await this.focusWithoutScrolling(field);
    await field.evaluate((element) => {
      if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
        element.select();
      }
    });
    if (text === '') {
      await this.page.keyboard.press('Delete');
      return;
    }
    await this.page.keyboard.insertText(text);
  }

  /** 卡片右上角的按钮，按中文名字找。 */
  cardButton(cardId: string, name: string): Locator {
    return this.header(cardId).getByRole('button', { name, exact: true });
  }

  /**
   * 卡窄了、标题栏放不下时收进「⋯」的按钮（放大、新增页签，见需求 0003）：
   * 打开「⋯」，返回菜单里的那一项。`moreLabel` 是「⋯」按钮在当前语言下的名字。
   */
  async foldedCardButton(cardId: string, name: string, moreLabel = MORE_ACTIONS): Promise<Locator> {
    await this.cardButton(cardId, moreLabel).click(WITHOUT_SCROLLING);
    return this.page.getByRole('menuitem', { name, exact: true });
  }

  /** 标题栏上的未保存标记。 */
  dirtyMarkers(cardId: string): Locator {
    return this.header(cardId).locator('[class*="_dirtyDot_"]');
  }

  /** 页签拖到空处要变成新卡时的落点虚线框。 */
  get dropPreview(): Locator {
    return this.areaElement.locator('[data-drop-preview]');
  }

  /** 拖动、缩放时浮现的网格点。 */
  get gridDots(): Locator {
    return this.areaElement.locator('[data-grid-dots]');
  }

  /** 浮岛（需求 0195）。 */
  get island(): Locator {
    return this.page.getByRole('toolbar', { name: '浮岛' });
  }

  /** 浮岛最右边的齿轮：打开设置，再点回来（需求 0196）。 */
  get settingsGear(): Locator {
    return this.island.getByRole('button', { name: '设置', exact: true });
  }

  /** 浮岛上的画布按钮：写着当前画布的名字，点开画布列表（需求 0196）。 */
  get islandCanvasButton(): Locator {
    return this.island.getByRole('button', { name: '画布列表' });
  }

  /** 从浮岛弹出的画布列表（需求 0196）。 */
  get canvasListPanel(): Locator {
    return this.page.getByRole('dialog', { name: '画布列表' });
  }

  /** 点浮岛的画布按钮打开画布列表，等它长出来、停稳。 */
  async openCanvasList(): Promise<void> {
    await this.islandCanvasButton.click(WITHOUT_SCROLLING);
    await expect(this.canvasListPanel).toBeVisible();
    await this.canvasListPanel.evaluate((list) =>
      Promise.all(list.getAnimations().map((animation) => animation.finished)),
    );
  }

  /** 画布列表里的一行，按画布名字找；先 {@link openCanvasList}。 */
  canvasRow(name: string): Locator {
    return this.canvasListPanel.getByRole('button', { name, exact: true });
  }

  /** 从浮岛的画布列表切到这张画布。 */
  async switchCanvasTo(name: string): Promise<void> {
    await this.openCanvasList();
    await this.canvasRow(name).click(WITHOUT_SCROLLING);
    await expect(this.canvasListPanel).toHaveCount(0);
  }

  /** 弹出的菜单。 */
  get menu(): Locator {
    return this.page.getByRole('menu');
  }

  /** 确认框。 */
  get confirmDialog(): Locator {
    return this.page.getByRole('alertdialog');
  }

  /** 底部的一条提示。 */
  toast(text: string | RegExp): Locator {
    return this.page.getByRole('status').filter({ hasText: text });
  }

  /** 一个元素停稳后在屏幕上的框：它自己和它所在的卡的过渡都播完了才量。 */
  async boxOf(locator: Locator): Promise<Box> {
    await expect.poll(() => isMoving(locator), { message: '元素一直在动' }).toBe(false);
    return this.currentBoxOf(locator);
  }

  private async currentBoxOf(locator: Locator): Promise<Box> {
    const box = await locator.boundingBox();
    if (box === null) {
      throw new Error('元素不可见');
    }
    return box;
  }

  /** 标题栏上能按住拖动的一点：页签条右边的空白，不碰页签和按钮。 */
  async grabPoint(cardId: string): Promise<Point> {
    const strip = await this.boxOf(this.page.locator(`[data-tab-strip="${cardId}"]`));
    const header = await this.boxOf(this.header(cardId));
    return { x: strip.x + strip.width + GRAB_PAST_STRIP_PX, y: header.y + header.height / 2 };
  }

  /** 拖一张卡的标题栏，整体挪动 `offset`（屏幕像素）后松手。 */
  async dragCardBy(cardId: string, offset: { x: number; y: number }): Promise<void> {
    const from = await this.grabPoint(cardId);
    await this.drag(from, { x: from.x + offset.x, y: from.y + offset.y });
  }

  /** 把一个页签插进另一张卡：按住页签，落到那张卡标题栏里页签条右边的空白上，等它染绿（停够 0.12 秒）再松手。 */
  async mergeTabInto(tabId: string, targetCardId: string): Promise<void> {
    const from = await this.centerOf(this.tabButton(tabId));
    await this.dragOntoHeader(from, targetCardId);
  }

  /** 把整张卡并进另一张卡：按住标题栏，落到那张卡的标题栏上，等它染绿再松手（需求 0188）。 */
  async mergeCardInto(sourceCardId: string, targetCardId: string): Promise<void> {
    await this.dragOntoHeader(await this.grabPoint(sourceCardId), targetCardId);
  }

  private async dragOntoHeader(from: Point, targetCardId: string): Promise<void> {
    const to = await this.grabPoint(targetCardId);
    await this.liftAndMoveTo(from, to);
    await expect(this.card(targetCardId)).toHaveAttribute('data-merge-target', 'true');
    await this.mouse.up();
  }

  /** 在 `from` 按下、挪一点点把东西拿起来，再一步挪到 `to`，不松手。测的是落在哪，不是怎么挪过去的。 */
  async liftAndMoveTo(from: Point, to: Point): Promise<void> {
    await this.mouse.move(from.x, from.y);
    await this.mouse.down();
    await this.mouse.move(from.x + DRAG_START_PX, from.y);
    await this.mouse.move(to.x, to.y);
  }

  /** 一个元素的中心。 */
  async centerOf(locator: Locator): Promise<Point> {
    const box = await this.boxOf(locator);
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  }

  /** 卡片的缩放手柄。 */
  resizeHandle(cardId: string, edge: string): Locator {
    return this.card(cardId).locator(`[data-edge="${edge}"]`);
  }

  /** 世界里的一块此刻画在屏幕上的哪儿（按界面上的镜头算）。 */
  async screenBoxOf(rect: WorldRect): Promise<Box> {
    const [area, camera] = await Promise.all([this.areaBox(), this.camera()]);
    return {
      ...onScreen(area, camera, rect),
      width: rect.w * camera.zoom,
      height: rect.h * camera.zoom,
    };
  }

  /** 画布区在屏幕上的框。 */
  areaBox(): Promise<Box> {
    return this.boxOf(this.areaElement);
  }

  /** 等一个元素停在 `expected` 上：框对上了，过渡也播完了（只差不到一个多像素时它可能还在滑）。 */
  async expectBox(locator: Locator, expected: Box | (() => Promise<Box>)): Promise<void> {
    await expect(async () => {
      const wanted = typeof expected === 'function' ? await expected() : expected;
      expect(await isMoving(locator), '还在过渡里').toBe(false);
      const actual = await this.currentBoxOf(locator);
      const gaps = {
        x: Math.abs(actual.x - wanted.x),
        y: Math.abs(actual.y - wanted.y),
        width: Math.abs(actual.width - wanted.width),
        height: Math.abs(actual.height - wanted.height),
      };
      const isClose = Object.values(gaps).every((gap) => gap < BOX_TOLERANCE_PX);
      expect(
        isClose,
        `屏幕上的框 ${JSON.stringify(actual)}，应该是 ${JSON.stringify(wanted)}`,
      ).toBe(true);
    }).toPass({ timeout: 3000 });
  }

  /** 等一张卡在界面上摆到世界里 `rect` 那一块。 */
  async expectCardAt(cardId: string, rect: WorldRect): Promise<void> {
    await this.expectBox(this.card(cardId), () => this.screenBoxOf(rect));
  }

  /** 屏幕上这一点露在最上面的是哪张卡；没有卡时是 `null`。 */
  cardIdAtPoint(point: Point): Promise<string | null> {
    return this.page.evaluate(
      ({ x, y }) =>
        document.elementFromPoint(x, y)?.closest('[data-card-id]')?.getAttribute('data-card-id') ??
        null,
      point,
    );
  }

  /**
   * 从现在起记下每张卡触发的过渡动画，用来核对「是动过去的，不是瞬移」。
   * 卡换层时它的元素会重建，所以监听挂在 document 上，不挂在某个元素上。
   */
  async recordTransitions(): Promise<void> {
    await this.page.evaluate(() => {
      const records: string[] = [];
      Reflect.set(globalThis, 'cardTransitions', records);
      document.addEventListener(
        'transitionrun',
        (event) => {
          const cardId =
            event.target instanceof Element ? event.target.getAttribute('data-card-id') : null;
          if (cardId !== null) {
            records.push(`${cardId} ${event.propertyName}`);
          }
        },
        true,
      );
    });
  }

  /** 从现在起逐帧记下一张卡在屏幕上的左边缘，用来抓一闪而过、量一次看不到的位置变化。 */
  async recordCardFrames(cardId: string): Promise<void> {
    await this.page.evaluate((id) => {
      const lefts: number[] = [];
      Reflect.set(globalThis, 'cardFrameLefts', lefts);
      const record = (): void => {
        const element = document.querySelector(`[data-card-id="${id}"]`);
        if (element !== null) {
          lefts.push(element.getBoundingClientRect().left);
        }
        if (Reflect.get(globalThis, 'cardFrameLefts') === lefts) {
          requestAnimationFrame(record);
        }
      };
      requestAnimationFrame(record);
    }, cardId);
  }

  /** 再等 `frameCount` 帧，停下 {@link recordCardFrames} 的记录，返回每一帧的左边缘。 */
  recordedCardFrames(frameCount: number): Promise<number[]> {
    return this.page.evaluate(async (count) => {
      for (let frame = 0; frame < count; frame += 1) {
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      }
      const recorded: unknown = Reflect.get(globalThis, 'cardFrameLefts');
      Reflect.set(globalThis, 'cardFrameLefts', null);
      if (!Array.isArray(recorded)) {
        throw new Error('还没开始逐帧记录');
      }
      return recorded.filter((left): left is number => typeof left === 'number');
    }, frameCount);
  }

  /** 某张卡从 {@link recordTransitions} 起触发过哪些属性的过渡动画。 */
  transitionsOf(cardId: string): Promise<string[]> {
    return this.page.evaluate((id) => {
      const recorded: unknown = Reflect.get(globalThis, 'cardTransitions');
      if (!Array.isArray(recorded)) {
        throw new Error('还没开始记录过渡动画');
      }
      const prefix = `${id} `;
      return recorded
        .filter((record): record is string => typeof record === 'string')
        .filter((record) => record.startsWith(prefix))
        .map((record) => record.slice(prefix.length));
    }, cardId);
  }

  /** 在世界里的一点上点右键「新增卡片」，返回新的空白卡的 id。 */
  async createBlankCardByRightClick(at: { x: number; y: number }): Promise<string> {
    const before = new Set((await this.canvas()).cards.map((card) => card.id));
    const point = await this.screenPointOf(at);
    await this.mouse.click(point.x, point.y, { button: 'right' });
    await this.menu.getByRole('menuitem', { name: NEW_CARD, exact: true }).click(WITHOUT_SCROLLING);
    await expect.poll(async () => (await this.canvas()).cards.length).toBe(before.size + 1);
    const created = (await this.canvas()).cards.find((card) => !before.has(card.id));
    if (created === undefined) {
      throw new Error('没有新建出卡片');
    }
    return created.id;
  }

  /** 在世界里的一点上点右键「新增卡片」，再在空白卡的宫格里选一种，返回新卡的 id。 */
  async createCardByRightClick(
    at: { x: number; y: number },
    cardTypeName: string,
  ): Promise<string> {
    const cardId = await this.createBlankCardByRightClick(at);
    await this.chooseCardType(cardId, cardTypeName);
    return cardId;
  }

  /**
   * 检查卡都不重叠（自动摆的新卡永远不叠，需求 0186）：模型里两两不重叠，界面上画出来的卡框也不重叠。
   * 离眼前远、没画的卡没有卡框，只查模型（需求 0023）。
   */
  async expectNoOverlap(): Promise<void> {
    const { cards } = await this.canvas();
    const pairs = cards.flatMap((first, index) =>
      cards.slice(index + 1).map((second) => ({ first, second })),
    );
    for (const { first, second } of pairs) {
      expect(rectsOverlap(first.rect, second.rect), `${first.id} 和 ${second.id} 重叠了`).toBe(
        false,
      );
    }
    await expect(async () => {
      const frames = await this.cardFramesOf(cards.map((card) => card.id));
      for (const { first, second } of pairs) {
        const firstFrame = frames.get(first.id);
        const secondFrame = frames.get(second.id);
        if (firstFrame === undefined || secondFrame === undefined) {
          continue;
        }
        expect(firstFrame.isMoving, `${first.id} 还在过渡里`).toBe(false);
        expect(secondFrame.isMoving, `${second.id} 还在过渡里`).toBe(false);
        const firstBox = firstFrame.box;
        const secondBox = secondFrame.box;
        const overlapWidth =
          Math.min(firstBox.x + firstBox.width, secondBox.x + secondBox.width) -
          Math.max(firstBox.x, secondBox.x);
        const overlapHeight =
          Math.min(firstBox.y + firstBox.height, secondBox.y + secondBox.height) -
          Math.max(firstBox.y, secondBox.y);
        const isOverlapping = overlapWidth > 1 && overlapHeight > 1;
        expect(isOverlapping, `界面上 ${first.id} 和 ${second.id} 的卡框重叠了`).toBe(false);
      }
    }).toPass({ timeout: 3000 });
  }

  /**
   * 几张卡此刻在界面上的样子，一次从页面里量完：还在不在过渡里、卡框在哪。滚出去没画的卡没有卡框，不在结果里
   * （需求 0023）。一张一张问要来回很多趟，机器忙时一轮还没问完就超时了。
   */
  private async cardFramesOf(cardIds: readonly string[]): Promise<Map<string, CardFrameSnapshot>> {
    const frames = await this.page.evaluate(
      (ids) =>
        ids.flatMap((id) => {
          const element = document.querySelector(`[data-card-id="${id}"]`);
          if (element === null) {
            return [];
          }
          const isAnimating = element
            .getAnimations()
            .some((animation) => animation.playState === 'running');
          const { x, y, width, height } = element.getBoundingClientRect();
          return [{ id, isMoving: isAnimating, box: { x, y, width, height } }];
        }),
      [...cardIds],
    );
    return new Map(frames.map((frame) => [frame.id, frame]));
  }

  /** 按住拖动：按下、分几步移动、松手，中间每一步都让页面有机会重画。 */
  async drag(from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
    const steps = 8;
    await this.mouse.move(from.x, from.y);
    await this.mouse.down();
    for (let step = 1; step <= steps; step += 1) {
      await this.mouse.move(
        from.x + ((to.x - from.x) * step) / steps,
        from.y + ((to.y - from.y) * step) / steps,
      );
    }
    await this.mouse.up();
  }
}
