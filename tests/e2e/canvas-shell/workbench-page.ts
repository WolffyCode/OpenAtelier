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

/** 占网格的卡（普通或固定）：位置是网格矩形。 */
type GridCardSnapshot = Extract<CardSnapshot, { readonly rect: unknown }>;

/** 网格上的一块矩形：列、行、宽（列数）、高（行数）。普通卡按画布算，固定卡按画布区（屏幕）算。 */
export type GridRect = GridCardSnapshot['rect'];

/** 悬浮卡的位置：四个数都是占画布区宽高的比例。 */
export type FloatBox = Extract<CardSnapshot, { readonly box: unknown }>['box'];

/** 卡片的三种状态：普通、固定、悬浮。 */
export type CardStatus = CardSnapshot['status'];

/** 占网格的两层：普通卡跟着画布滚动，固定卡钉在画布区上。 */
type GridLayer = GridCardSnapshot['status'];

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

/** 网格在屏幕上的样子：某一层第 0 列第 0 行网格线的屏幕坐标、格子大小。 */
interface ScreenGrid {
  readonly originX: number;
  readonly originY: number;
  readonly colPx: number;
  readonly rowPx: number;
}

/** 屏幕上的一个框。 */
export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** 卡片之间、卡片和画布区边上的间距（像素），跟 workbench 的 CARD_GAP 一样。 */
export const CARD_GAP = 12;
// 画布四周留半个间距
const GRID_PAD = CARD_GAP / 2;
const VISIBLE_COLS = 32;
const GRID_ROWS = 16;
const HALF_CELL = 0.5;
const NORMAL_LAYER: GridLayer = 'normal';
const TAB_LOADING: TestTabSnapshot['status'] = 'loading';
// 按下后要挪过 4 像素拖动才算开始
const DRAG_START_PX = 6;
// 并进别的卡时落在哪：卡左右的正中，离四道缝都远，稳稳落在合并区里（需求 0013）
const MERGE_DEPTH = 0.5;
// 指针落在缝里、往卡这边多少像素：在缝的感应带里，又不碰到别的缝
const INTO_SEAM_PX = 2;
// 浏览器把元素摆在小数像素上，量出来的框跟算出来的差不到一个多像素
const BOX_TOLERANCE_PX = 1.5;
// 中文环境下的文案：本文件的帮手都在中文环境里用
const NEW_CARD = '新增卡片';
const NEW_TAB = '新增页签';
const MORE_ACTIONS = '更多';
const CARD_TYPE_GRID = '选一种卡片';
const BLANK_TAB = 'blank';

/**
 * 点卡片里的东西（标题栏按钮、页签、内容里的按钮和输入框）一律带上它：Playwright 照样等元素停稳再点，
 * 只是不替用户滚动。不带的话，元素还在过渡里（刚摆好、刚换状态）时 Playwright 会重试，从第 2 次起
 * 依次按 end、center、start 对齐调 scrollIntoView，把画布视口滚走（实测「固定」按钮第 4 次按 start
 * 对齐会滚 190 像素），后面按格子算的屏幕位置就全错了。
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

function rectsOverlap(first: GridRect, second: GridRect): boolean {
  const isApartHorizontally =
    first.col + first.w <= second.col || second.col + second.w <= first.col;
  const isApartVertically = first.row + first.h <= second.row || second.row + second.h <= first.row;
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

  async open(): Promise<void> {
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

  async createCard(cardTypeId: string, at?: { col: number; row: number }): Promise<CreatedCard> {
    const created = await this.page.evaluate(
      ([type, cell]) => globalThis.openatelierTest?.createCard(type, cell),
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

  /** 横向滚动的视口。 */
  get viewport(): Locator {
    return this.page.locator('[data-canvas-viewport]');
  }

  // 不按名字找画布区：英文页面里它叫 Canvas
  private get areaElement(): Locator {
    return this.page.locator('[role="region"]:has([data-canvas-viewport])');
  }

  // 三层都铺满画布区：普通卡那层跟着横向滚动，要扣掉滚动；固定卡那层不滚，第 0 列就是画布区最左边
  private async screenGrid(layer: GridLayer = NORMAL_LAYER): Promise<ScreenGrid> {
    const area = await this.areaBox();
    const scrolled = layer === NORMAL_LAYER ? await this.scrollLeft() : 0;
    return {
      originX: area.x + GRID_PAD - scrolled,
      originY: area.y + GRID_PAD,
      colPx: (area.width - GRID_PAD * 2) / VISIBLE_COLS,
      rowPx: (area.height - GRID_PAD * 2) / GRID_ROWS,
    };
  }

  /** 一列多宽、一行多高（像素），按整个画布区算。 */
  async cellSize(): Promise<{ colPx: number; rowPx: number }> {
    const { colPx, rowPx } = await this.screenGrid();
    return { colPx, rowPx };
  }

  /** 画布区里一格的中心（屏幕坐标），用来右键、拖放。 */
  async cellCenter(cell: { col: number; row: number }): Promise<Point> {
    return this.gridPoint({ col: cell.col + HALF_CELL, row: cell.row + HALF_CELL });
  }

  /** 滚动画布里网格线交点的屏幕坐标：第 `col` 列左边那条竖线、第 `row` 行上边那条横线，可以是小数。 */
  async gridPoint(line: { col: number; row: number }): Promise<Point> {
    const grid = await this.screenGrid();
    return { x: grid.originX + line.col * grid.colPx, y: grid.originY + line.row * grid.rowPx };
  }

  /** 视口横向滚了多少像素。 */
  scrollLeft(): Promise<number> {
    return this.viewport.evaluate((element) => element.scrollLeft);
  }

  /** 等视口不再滚动（隔两帧滚动位置不变），返回停下时的滚动位置。 */
  async settledScrollLeft(): Promise<number> {
    const isStill = (): Promise<boolean> =>
      this.viewport.evaluate(async (element) => {
        const before = element.scrollLeft;
        await new Promise<void>((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
        });
        return element.scrollLeft === before;
      });
    await expect.poll(isStill, { message: '画布一直在滚' }).toBe(true);
    return this.scrollLeft();
  }

  /**
   * 从现在起由页面自己记下指针最后一次移动、视口第一次滚动的时刻，用来核对「拖到边缘要停留一会儿才滚」。
   * 在测试进程里掐表不准：机器忙时浏览器和测试进程之间一来一回就能耗掉几百毫秒。
   */
  async recordEdgeScroll(): Promise<void> {
    await this.viewport.evaluate((element) => {
      const timing = { lastMoveAt: 0, firstScrollAt: 0 };
      Reflect.set(globalThis, 'edgeScrollTiming', timing);
      const recordMove = (): void => {
        if (timing.firstScrollAt === 0) {
          timing.lastMoveAt = performance.now();
        }
      };
      window.addEventListener('pointermove', recordMove, true);
      element.addEventListener(
        'scroll',
        () => {
          timing.firstScrollAt = performance.now();
          window.removeEventListener('pointermove', recordMove, true);
        },
        { once: true },
      );
    });
  }

  /** 等视口滚起来，返回从指针最后一次移动（停在边缘上）到第一次滚动隔了多少毫秒。 */
  async edgeScrollDelay(): Promise<number> {
    const readTiming = (): Promise<{ lastMoveAt: number; firstScrollAt: number }> =>
      this.page.evaluate(() => {
        const timing: unknown = Reflect.get(globalThis, 'edgeScrollTiming');
        if (typeof timing !== 'object' || timing === null) {
          throw new Error('还没开始记录');
        }
        return {
          lastMoveAt: Number(Reflect.get(timing, 'lastMoveAt')),
          firstScrollAt: Number(Reflect.get(timing, 'firstScrollAt')),
        };
      });
    await expect.poll(async () => (await readTiming()).firstScrollAt).toBeGreaterThan(0);
    const timing = await readTiming();
    return timing.firstScrollAt - timing.lastMoveAt;
  }

  /** 像触控板横滑一样，直接把视口滚到某个位置。 */
  async scrollTo(left: number): Promise<void> {
    await this.viewport.evaluate((element, value) => {
      element.scrollLeft = value;
    }, left);
  }

  /** 一张卡在模型里的样子。 */
  async cardState(cardId: string): Promise<CardSnapshot> {
    const card = (await this.canvas()).cards.find((each) => each.id === cardId);
    if (card === undefined) {
      throw new Error(`画布上没有卡片 ${cardId}`);
    }
    return card;
  }

  /** 一张占网格的卡（普通或固定）在模型里的位置和大小。 */
  async rectOf(cardId: string): Promise<GridRect> {
    const card = await this.cardState(cardId);
    if (card.status === 'floating') {
      throw new Error(`卡片 ${cardId} 是悬浮的，位置按比例算，没有网格矩形`);
    }
    return card.rect;
  }

  /** 一张悬浮的卡在模型里占画布区的比例。 */
  async floatBoxOf(cardId: string): Promise<FloatBox> {
    const card = await this.cardState(cardId);
    if (card.status !== 'floating') {
      throw new Error(`卡片 ${cardId} 不是悬浮的，位置按网格算`);
    }
    return card.box;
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
   * 在滚动画布的给定位置摆一张普通卡：先用测试钩子建卡（不给落点，它自己找空位，不挤任何卡），
   * 再用缩放命令把它放到位，等界面画出来、页签的内容建好。缩放命令压住谁就把谁挤开，
   * 所以依次摆的几张卡目标位置要互不重叠，前面摆好的卡才不会被挤走。
   */
  async placeCard(cardTypeId: string, rect: GridRect): Promise<CreatedCard> {
    const card = await this.createCard(cardTypeId);
    await this.dispatchCanvas('resizeCard', { cardId: card.cardId, rect });
    await this.expectCardAt(card.cardId, rect);
    await this.expectTabSettled(card.tabId);
    return card;
  }

  /**
   * 在离眼前很远的地方摆一张卡（眼前这一屏左右半屏以外）：画布不画它（需求 0023），所以只等模型里摆好、
   * 页签的内容建好，不等它出现在页面上。
   */
  async placeFarCard(cardTypeId: string, rect: GridRect): Promise<CreatedCard> {
    const card = await this.createCard(cardTypeId);
    await this.dispatchCanvas('resizeCard', { cardId: card.cardId, rect });
    await expect.poll(() => this.rectOf(card.cardId)).toEqual(rect);
    await expect(this.card(card.cardId)).toHaveCount(0);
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
   * 卡窄了、标题栏放不下时收进「⋯」的按钮（放大、新增页签、固定、悬浮，见需求 0003）：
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

  /** 拖动时的落点预览框；放不下时它带着 `data-blocked="true"`。 */
  get dropPreview(): Locator {
    return this.areaElement.locator('[data-drop-preview]');
  }

  /** 一张卡上的合并高亮：指针在它中间停 0.15 秒后出现，再停 0.35 秒变成 `ready`。 */
  mergeOverlay(cardId: string): Locator {
    return this.card(cardId).locator('[data-merge-target]');
  }

  /** 等一张卡的合并高亮亮满（停够了，松手就并进去）。 */
  async expectMergeReady(cardId: string): Promise<void> {
    await expect(this.mergeOverlay(cardId)).toHaveAttribute('data-merge-target', 'ready');
  }

  /**
   * 一张卡上横向的一点：`fromEdge` 是从哪边量，`depth` 是占卡宽的比例（0.3～0.7 在合并区里）；
   * 竖直方向取卡的正中。
   */
  async pointInCard(
    cardId: string,
    place: { readonly fromEdge: 'left' | 'right'; readonly depth: number },
  ): Promise<Point> {
    const box = await this.boxOf(this.card(cardId));
    const offset = place.depth * box.width;
    return {
      x: place.fromEdge === 'right' ? box.x + box.width - offset : box.x + offset,
      y: box.y + box.height / 2,
    };
  }

  /**
   * 一张卡某道缝里、往卡这边 2 像素的一点（卡此刻在屏幕上的位置）：竖缝在标题栏那一高，横缝在卡左右的正中。
   * 缝在卡框外半个间距处，两张挨着的卡的缝是同一条。
   */
  async seamPoint(cardId: string, side: 'left' | 'right' | 'top' | 'bottom'): Promise<Point> {
    const box = await this.boxOf(this.card(cardId));
    const header = await this.boxOf(this.header(cardId));
    const halfGap = CARD_GAP / 2;
    const headerY = header.y + header.height / 2;
    const middleX = box.x + box.width / 2;
    const points = {
      left: { x: box.x - halfGap + INTO_SEAM_PX, y: headerY },
      right: { x: box.x + box.width + halfGap - INTO_SEAM_PX, y: headerY },
      top: { x: middleX, y: box.y - halfGap + INTO_SEAM_PX },
      bottom: { x: middleX, y: box.y + box.height + halfGap - INTO_SEAM_PX },
    };
    return points[side];
  }

  /** 正对着的那道缝亮成的一整条；`data-active-seam` 是「卡 id:哪一边」。 */
  get activeSeam(): Locator {
    return this.areaElement.locator('[data-active-seam]');
  }

  /** 合并时指针上方的圈和提示：没走满是 `pending`，走满是 `ready`。 */
  get mergeBadge(): Locator {
    return this.page.locator('[data-merge-badge]');
  }

  /** 拖动、缩放时浮现的网格点。 */
  get gridDots(): Locator {
    return this.areaElement.locator('[data-grid-dots]');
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
    return { x: strip.x + strip.width + GRID_PAD, y: header.y + header.height / 2 };
  }

  /** 拖一张卡的标题栏，整体挪动若干列、若干行后松手。 */
  async dragCardBy(cardId: string, offset: { cols: number; rows: number }): Promise<void> {
    const from = await this.grabPoint(cardId);
    const { colPx, rowPx } = await this.cellSize();
    await this.drag(from, { x: from.x + offset.cols * colPx, y: from.y + offset.rows * rowPx });
  }

  /**
   * 把一张卡整张并进另一张卡：按住标题栏，一步落到目标卡的标题栏上再松手。
   * 只是顺带用到合并的用例用它，不经过中间的插入预览；合并本身的手感由专门的用例一点点拖着验。
   */
  async mergeCardInto(sourceCardId: string, targetCardId: string): Promise<void> {
    const from = await this.grabPoint(sourceCardId);
    await this.dragIntoMergeZone(from, targetCardId);
  }

  /** 把一个页签并进另一张卡：按住页签，落到那张卡的合并区，等它亮满再松手。 */
  async mergeTabInto(tabId: string, targetCardId: string): Promise<void> {
    const from = await this.centerOf(this.tabButton(tabId));
    await this.dragIntoMergeZone(from, targetCardId);
  }

  /**
   * 在 `from` 按下、挪一点点把东西拿起来，再一步挪到 `to`，不松手。中间不经过别的卡和缝：分好几步挪时，
   * 机器忙的话两步之间会超过「停住」的 90 毫秒，路过的缝就当成停下了，让出空位并占住（需求 0014），
   * 最后亮的就不是要测的那道缝。测的是落在哪，不是怎么挪过去的。
   */
  async liftAndMoveTo(from: Point, to: Point): Promise<void> {
    await this.mouse.move(from.x, from.y);
    await this.mouse.down();
    await this.mouse.move(from.x + DRAG_START_PX, from.y);
    await this.mouse.move(to.x, to.y);
  }

  /** 从 `from` 拖到目标卡左右的正中（合并区），等整张卡亮满了才松手。 */
  private async dragIntoMergeZone(from: Point, targetCardId: string): Promise<void> {
    const box = await this.boxOf(this.card(targetCardId));
    const fromEdge = from.x < box.x ? 'left' : 'right';
    const to = await this.pointInCard(targetCardId, { fromEdge, depth: MERGE_DEPTH });
    await this.liftAndMoveTo(from, to);
    await this.expectMergeReady(targetCardId);
    await this.mouse.up();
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

  /** 网格矩形对应的卡框在屏幕上的位置（扣掉卡片之间的间距）；`layer` 是卡在哪一层。 */
  async screenBoxOf(rect: GridRect, layer: GridLayer = NORMAL_LAYER): Promise<Box> {
    const grid = await this.screenGrid(layer);
    return {
      x: grid.originX + rect.col * grid.colPx + CARD_GAP / 2,
      y: grid.originY + rect.row * grid.rowPx + CARD_GAP / 2,
      width: rect.w * grid.colPx - CARD_GAP,
      height: rect.h * grid.rowPx - CARD_GAP,
    };
  }

  /** 悬浮卡的比例对应的卡框在屏幕上的位置：按画布区的大小换算，不吸附格子、不扣间距。 */
  async floatScreenBox(box: FloatBox): Promise<Box> {
    const area = await this.areaBox();
    return {
      x: area.x + box.left * area.width,
      y: area.y + box.top * area.height,
      width: box.width * area.width,
      height: box.height * area.height,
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

  /** 等一张卡在界面上摆到网格矩形 `rect` 的位置；`layer` 是卡在哪一层。 */
  async expectCardAt(
    cardId: string,
    rect: GridRect,
    layer: GridLayer = NORMAL_LAYER,
  ): Promise<void> {
    await this.expectBox(this.card(cardId), () => this.screenBoxOf(rect, layer));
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

  /** 在滚动画布的一格上点右键「新增卡片」，返回新的空白卡的 id。 */
  async createBlankCardByRightClick(cell: { col: number; row: number }): Promise<string> {
    const before = new Set((await this.canvas()).cards.map((card) => card.id));
    const point = await this.cellCenter(cell);
    await this.mouse.click(point.x, point.y, { button: 'right' });
    await this.menu.getByRole('menuitem', { name: NEW_CARD, exact: true }).click(WITHOUT_SCROLLING);
    await expect.poll(async () => (await this.canvas()).cards.length).toBe(before.size + 1);
    const created = (await this.canvas()).cards.find((card) => !before.has(card.id));
    if (created === undefined) {
      throw new Error('没有新建出卡片');
    }
    return created.id;
  }

  /** 在滚动画布的一格上点右键「新增卡片」，再在空白卡的宫格里选一种，返回新卡的 id。 */
  async createCardByRightClick(
    cell: { col: number; row: number },
    cardTypeName: string,
  ): Promise<string> {
    const cardId = await this.createBlankCardByRightClick(cell);
    await this.chooseCardType(cardId, cardTypeName);
    return cardId;
  }

  /**
   * 检查同一层的卡都不重叠：模型里普通卡之间、固定卡之间两两不重叠，界面上画出来的卡框也不重叠
   * （卡框可能还在过渡动画里，等它停下）。滚出去没画的卡没有卡框，只查模型（需求 0023）。
   * 不同层的卡、悬浮的卡本来就可以叠在一起，不查。
   */
  async expectNoOverlap(): Promise<void> {
    const { cards } = await this.canvas();
    const gridCards = cards.flatMap((card) => (card.status === 'floating' ? [] : [card]));
    const pairs = gridCards.flatMap((first, index) =>
      gridCards
        .slice(index + 1)
        .filter((second) => first.status === second.status)
        .map((second) => ({ first, second })),
    );
    for (const { first, second } of pairs) {
      expect(rectsOverlap(first.rect, second.rect), `${first.id} 和 ${second.id} 重叠了`).toBe(
        false,
      );
    }
    await expect(async () => {
      const frames = await this.cardFramesOf(gridCards.map((card) => card.id));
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
