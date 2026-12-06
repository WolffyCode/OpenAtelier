import { expect, type Locator, type Page } from '@playwright/test';
import { WITHOUT_SCROLLING, WorkbenchPage } from '../canvas-shell/workbench-page.ts';

/** 端到端测试操作设置页的入口（需求 0048）；按中文名字找，只在中文页面里能用。 */
export class SettingsUnderTest {
  readonly workbench: WorkbenchPage;
  private readonly page: Page;

  constructor(page: Page) {
    this.page = page;
    this.workbench = new WorkbenchPage(page);
  }

  /** 中间那一页。 */
  get region(): Locator {
    return this.page.getByRole('region', { name: '设置' });
  }

  /** 窄条最下面的设置。 */
  get railButton(): Locator {
    return this.page
      .getByRole('navigation', { name: '画布列表' })
      .getByRole('button', { name: '设置', exact: true });
  }

  /** 左边第一张卡里列页签的那一块。 */
  get tabs(): Locator {
    return this.page.getByRole('navigation', { name: '设置页签' });
  }

  get searchBox(): Locator {
    return this.page.getByRole('textbox', { name: '搜索设置' });
  }

  tab(title: string): Locator {
    return this.tabs.getByRole('button', { name: title });
  }

  /** 一张卡，按它的标题找。 */
  card(title: string): Locator {
    return this.region.getByRole('group', { name: title, exact: true });
  }

  /** 现在开着的卡，从左到右、从上到下各叫什么。 */
  cardTitles(): Promise<(string | null)[]> {
    return this.region
      .getByRole('group')
      .evaluateAll((cards) => cards.map((card) => card.getAttribute('aria-label')));
  }

  async open(): Promise<void> {
    await this.workbench.open();
    await this.railButton.click(WITHOUT_SCROLLING);
    await expect(this.region).toBeVisible();
  }

  async selectTab(title: string): Promise<void> {
    await this.tab(title).click(WITHOUT_SCROLLING);
    await expect(this.tab(title)).toHaveAttribute('aria-current', 'true');
  }

  /** 点一张卡里的一项，等右边那张开出来、整排停下。 */
  async openNext(cardTitle: string, item: string): Promise<void> {
    await this.card(cardTitle)
      .getByRole('button', { name: item, exact: true })
      .click(WITHOUT_SCROLLING);
    await expect(this.card(`${cardTitle}${item}`)).toBeVisible();
    await this.settled();
  }

  /** 等整排卡不再滚、卡都进完场。 */
  async settled(): Promise<void> {
    let previous = '';
    await expect
      .poll(async () => {
        const boxes = await this.region
          .getByRole('group')
          .evaluateAll((cards) => cards.map((card) => card.getBoundingClientRect().left));
        const isStill = previous === boxes.join(' ');
        previous = boxes.join(' ');
        return isStill;
      })
      .toBe(true);
  }

  async installDemoTabs(): Promise<void> {
    await this.page.evaluate(() => globalThis.openatelierTest?.demoSettings.install());
  }

  async uninstallDemoTabs(): Promise<void> {
    await this.page.evaluate(() => globalThis.openatelierTest?.demoSettings.uninstall());
  }
}
