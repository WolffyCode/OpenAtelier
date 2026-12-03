import { expect, type Locator, type Page } from '@playwright/test';
import type { TestTabSnapshot } from '@openatelier/testkit';

type CanvasListSnapshot = ReturnType<NonNullable<typeof globalThis.openatelierTest>['canvasList']>;
type CanvasSnapshot = NonNullable<
  ReturnType<NonNullable<typeof globalThis.openatelierTest>['canvas']>
>;

/** 模型里的一张卡。 */
type CardSnapshot = CanvasSnapshot['cards'][number];

/** 网格上的一块矩形：列、行、宽（列数）、高（行数）。 */
export type GridRect = CardSnapshot['rect'];

/** 屏幕上的一点。 */
interface Point {
  readonly x: number;
  readonly y: number;
}

/** 网格在屏幕上的样子：滚动画布第 0 列第 0 行网格线的屏幕坐标（已经扣掉横向滚动）、格子大小。 */
interface ScreenGrid {
  readonly originX: number;
  readonly originY: number;
  readonly colPx: number;
  readonly rowPx: number;
}

/** 屏幕上的一个框。 */
interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const GRID_PAD = 4;
const CARD_GAP = 8;
const VISIBLE_COLS = 32;
const GRID_ROWS = 16;
const HALF_CELL = 0.5;
// 浏览器把元素摆在小数像素上，量出来的框跟算出来的差不到一个多像素
const BOX_TOLERANCE_PX = 1.5;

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

/** 示例卡片的卡片类型 id。 */
export const DEMO = {
  note: 'openatelier.demo/note',
  counter: 'openatelier.demo/counter',
  faulty: 'openatelier.demo/faulty',
  broken: 'openatelier.demo/broken',
} as const;

/**
 * 端到端测试操作工作台的入口：打开测试构建的页面，经测试钩子读模型状态、摆卡片，
 * 再从界面核对。按中文名字找的定位（画布区、卡片按钮）只在中文页面里能用；量网格的方法不看语言。
 */
export class WorkbenchPage {
  readonly page: Page;

  constructor(page: Page) {
    this.page = page;
  }

  async open(): Promise<void> {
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

  private async screenGrid(): Promise<ScreenGrid> {
    const box = await this.viewport.boundingBox();
    const area = await this.areaElement.boundingBox();
    if (box === null || area === null) {
      throw new Error('画布视口不可见');
    }
    const scrollLeft = await this.scrollLeft();
    return {
      originX: box.x + GRID_PAD - scrollLeft,
      originY: box.y + GRID_PAD,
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

  /** 一张卡在模型里的位置和大小。 */
  async rectOf(cardId: string): Promise<GridRect> {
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
   * 在给定的位置摆一张卡：先用测试钩子建卡，再用缩放命令把它放到位，等界面画出来。
   * 依次摆几张时，前面的卡都已经在目标位置上，新建的卡总能找到地方，再缩放到不跟它们重叠的目标位置。
   */
  async placeCard(cardTypeId: string, rect: GridRect): Promise<CreatedCard> {
    const card = await this.createCard(cardTypeId);
    await this.dispatchCanvas('resizeCard', { cardId: card.cardId, rect });
    await this.expectCardAt(card.cardId, rect);
    return card;
  }

  /** 用测试钩子在卡里加一个页签（组件 id 跟示例卡片的卡片类型 id 一样），返回新页签的 id。 */
  async addTab(cardId: string, component: string): Promise<string> {
    await this.dispatchCanvas('addTab', { cardId, tab: { component, params: {} } });
    return (await this.cardState(cardId)).activeTabId;
  }

  /** 页签模型的状态；模型没建好时是 `undefined`。 */
  async tabState(tabId: string): Promise<unknown> {
    return (await this.tab(tabId))?.state;
  }

  /** 页签的模型是不是活动的（没暂停）。 */
  async isTabActive(tabId: string): Promise<boolean> {
    return (await this.tab(tabId))?.isActive ?? false;
  }

  /** 卡片右上角的按钮，按中文名字找。 */
  cardButton(cardId: string, name: string): Locator {
    return this.header(cardId).getByRole('button', { name, exact: true });
  }

  /** 标题栏上的未保存标记。 */
  dirtyMarkers(cardId: string): Locator {
    return this.header(cardId).locator('[class*="_dirtyDot_"]');
  }

  /** 拖动时的落点预览框。 */
  get dropPreview(): Locator {
    return this.page.locator('[data-valid]');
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
  toast(text: string): Locator {
    return this.page.getByRole('status').filter({ hasText: text });
  }

  /** 一个元素在屏幕上的框。 */
  async boxOf(locator: Locator): Promise<Box> {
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

  /** 一个元素的中心。 */
  async centerOf(locator: Locator): Promise<Point> {
    const box = await this.boxOf(locator);
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  }

  /** 卡片的缩放手柄。 */
  resizeHandle(cardId: string, edge: string): Locator {
    return this.card(cardId).locator(`[data-edge="${edge}"]`);
  }

  /** 网格矩形对应的卡框在屏幕上的位置（扣掉卡片之间的间距）；固定的卡按固定区算。 */
  async screenBoxOf(rect: GridRect, isPinned = false): Promise<Box> {
    const grid = await this.screenGrid();
    const area = await this.boxOf(this.areaElement);
    const originX = isPinned ? area.x + GRID_PAD : grid.originX;
    return {
      x: originX + rect.col * grid.colPx + CARD_GAP / 2,
      y: grid.originY + rect.row * grid.rowPx + CARD_GAP / 2,
      width: rect.w * grid.colPx - CARD_GAP,
      height: rect.h * grid.rowPx - CARD_GAP,
    };
  }

  /** 画布区在屏幕上的框。 */
  areaBox(): Promise<Box> {
    return this.boxOf(this.areaElement);
  }

  /** 等一个元素在屏幕上的框跟 `expected` 一样（卡片挪动有过渡动画，等它停下）。 */
  async expectBox(locator: Locator, expected: Box | (() => Promise<Box>)): Promise<void> {
    await expect(async () => {
      const wanted = typeof expected === 'function' ? await expected() : expected;
      const actual = await this.boxOf(locator);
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

  /** 等一张卡在界面上摆到网格矩形 `rect` 的位置。 */
  async expectCardAt(cardId: string, rect: GridRect, isPinned = false): Promise<void> {
    await this.expectBox(this.card(cardId), () => this.screenBoxOf(rect, isPinned));
  }

  /** 在滚动画布的一格上点右键，从「新建卡片」里选一种，返回新卡的 id。 */
  async createCardByRightClick(
    cell: { col: number; row: number },
    cardTypeName: string,
  ): Promise<string> {
    const before = new Set((await this.canvas()).cards.map((card) => card.id));
    const point = await this.cellCenter(cell);
    await this.page.mouse.click(point.x, point.y, { button: 'right' });
    await this.menu.getByRole('menuitem', { name: cardTypeName, exact: true }).click();
    await expect.poll(async () => (await this.canvas()).cards.length).toBe(before.size + 1);
    const created = (await this.canvas()).cards.find((card) => !before.has(card.id));
    if (created === undefined) {
      throw new Error('没有新建出卡片');
    }
    return created.id;
  }

  /**
   * 检查画布上的卡都不重叠：模型里同一区（固定区或滚动画布）的卡两两不重叠，
   * 界面上同一区的卡框也不重叠（卡框可能还在过渡动画里，等它停下）。
   */
  async expectNoOverlap(): Promise<void> {
    const { cards } = await this.canvas();
    const pairs = cards.flatMap((first, index) =>
      cards
        .slice(index + 1)
        .filter((second) => first.isPinned === second.isPinned)
        .map((second) => ({ first, second })),
    );
    for (const { first, second } of pairs) {
      expect(rectsOverlap(first.rect, second.rect), `${first.id} 和 ${second.id} 重叠了`).toBe(
        false,
      );
    }
    await expect(async () => {
      for (const { first, second } of pairs) {
        const firstBox = await this.boxOf(this.card(first.id));
        const secondBox = await this.boxOf(this.card(second.id));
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

  /** 按住拖动：按下、分几步移动、松手，中间每一步都让页面有机会重画。 */
  async drag(from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
    const steps = 8;
    await this.page.mouse.move(from.x, from.y);
    await this.page.mouse.down();
    for (let step = 1; step <= steps; step += 1) {
      await this.page.mouse.move(
        from.x + ((to.x - from.x) * step) / steps,
        from.y + ((to.y - from.y) * step) / steps,
      );
    }
    await this.page.mouse.up();
  }
}
