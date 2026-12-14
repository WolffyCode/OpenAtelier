import { expect, type Locator, type Page } from '@playwright/test';
import type { HostProcess } from '@openatelier/testkit/node';
import { clickInView, WITHOUT_SCROLLING, WorkbenchPage } from '../canvas-shell/workbench-page.ts';
import { connectHost } from '@openatelier/testkit/e2e';

/** 左栏的三组（需求 0270）。 */
export type SettingsGroupName = '系统' | '组件' | '主机';

// 层、目录条上的读屏名字照设置插件 page/messages.ts
const SHORTCUTS = '快捷键';
const RECORDING = '按下新的组合键';
const BACK_TO = (place: string): RegExp => new RegExp(`^回到「${escapeRegExp(place)}」`);

function escapeRegExp(text: string): string {
  return text.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
}

/**
 * 端到端测试操作设置的入口（需求 0048、0270）；按中文名字找，只在中文页面里能用。新框架：左栏「设置的目录」分三组，右边顶上
 * 目录条「在设置里的位置」，下面一次只露一层（读屏是 `group`，名字是页名或内容的标题）；组名点了进组的总览页。
 */
export class SettingsUnderTest {
  readonly workbench: WorkbenchPage;
  private readonly page: Page;

  constructor(page: Page) {
    this.page = page;
    this.workbench = new WorkbenchPage(page);
  }

  /** 浮在画布上的设置面板。 */
  get panel(): Locator {
    return this.page.getByRole('dialog', { name: '设置' });
  }

  /** 面板里的设置：左栏加右边。 */
  get region(): Locator {
    return this.page.getByRole('region', { name: '设置', exact: true });
  }

  /** 浮岛最右边的齿轮（需求 0196）。 */
  get gearButton(): Locator {
    return this.workbench.settingsGear;
  }

  /** 左栏的树：三组、组下的页、页下的子页。 */
  get tree(): Locator {
    return this.page.getByRole('navigation', { name: '设置的目录' });
  }

  /** 右边顶上的目录条，它就是这一层的标题。 */
  get breadcrumb(): Locator {
    return this.page.getByRole('navigation', { name: '在设置里的位置' });
  }

  get searchBox(): Locator {
    return this.page.getByRole('textbox', { name: '搜索设置' });
  }

  /** 搜索结果那一块。 */
  get results(): Locator {
    return this.region.getByRole('region', { name: '搜索结果' });
  }

  /** 组的总览页（不管哪一组）。 */
  get overview(): Locator {
    return this.region.locator('[data-settings-overview]');
  }

  /** 左栏的一组（组名、它的页）。 */
  group(name: SettingsGroupName): Locator {
    return this.tree.getByRole('region', { name, exact: true });
  }

  /** 左栏的组名，点了进这一组的总览页；主机那组写「主机 · 机器名」（需求 0301，机器名每台不一样）。 */
  groupButton(name: SettingsGroupName): Locator {
    const title = name === '主机' ? /^主机 · \S/u : name;
    return this.group(name).getByRole('button', { name: title, exact: true });
  }

  /** 左栏的一页或子页，按名字找（名字后面可能跟着角标，按名字那一截认）。 */
  navItem(title: string): Locator {
    return this.tree
      .getByRole('button')
      .filter({ has: this.page.getByText(title, { exact: true }) });
  }

  /** 露着的那一层，按它的名字找；挂着、藏起来的上面几层读屏看不见（`aria-hidden`），找不到。 */
  layer(title: string): Locator {
    return this.region.getByRole('group', { name: title, exact: true });
  }

  /** 露着的那一层，不管叫什么。 */
  get shownLayer(): Locator {
    return this.region.locator('[data-settings-layer][data-hidden="false"]');
  }

  /** 目录条上能点的一节：点了回到那一层。 */
  crumb(place: string): Locator {
    return this.breadcrumb.getByRole('button', { name: BACK_TO(place) });
  }

  /** 目录条各节的字，从组起。 */
  crumbTexts(): Promise<string[]> {
    return this.breadcrumb.getByRole('listitem').allInnerTexts();
  }

  /** 打开页面，点齿轮开设置。第一次打开落在系统组的总览页。 */
  async open(): Promise<void> {
    await this.workbench.open();
    await this.gearButton.click(WITHOUT_SCROLLING);
    await expect(this.region).toBeVisible();
  }

  /** 点左栏的一页（或子页），等它那一层露出来、动效走完。 */
  async openPage(title: string): Promise<void> {
    await this.navItem(title).click(WITHOUT_SCROLLING);
    await expect(this.navItem(title)).toHaveAttribute('aria-current', 'page');
    await expect(this.layer(title)).toBeVisible();
    await this.settled();
  }

  /** 点左栏的组名，等总览页出来；主机那组的组名是换主机的下拉（需求 0303），选正在看的那台。 */
  async openOverview(name: SettingsGroupName): Promise<void> {
    await this.groupButton(name).click(WITHOUT_SCROLLING);
    if (name === '主机') {
      await this.page
        .getByRole('menu', { name: '换主机' })
        .getByRole('menuitemcheckbox', { checked: true })
        .click(WITHOUT_SCROLLING);
    }
    await expect(this.groupButton(name)).toHaveAttribute('aria-current', 'page');
    await expect(this.overview).toBeVisible();
    await this.settled();
  }

  /**
   * 在露着的那一层里点一项往下一层，等名字是 `layerTitle` 的那层露出来（不给就跟点的那项同名）。往下一层的一行（需求 0287）
   * 名字后面跟着说明和现在的值，用 `^名字` 的正则找。
   */
  async openNext(item: string | RegExp, layerTitle = String(item)): Promise<void> {
    const name = typeof item === 'string' ? { name: item, exact: true } : { name: item };
    await this.shownLayer.getByRole('button', name).click(WITHOUT_SCROLLING);
    await expect(this.layer(layerTitle)).toBeVisible();
    await this.settled();
  }

  /** 等右边的进场、退场动效都走完。 */
  async settled(): Promise<void> {
    await expect
      .poll(() =>
        this.region.evaluate((element) => element.getAnimations({ subtree: true }).length),
      )
      .toBe(0);
  }

  /** 「通用」里一行的下拉框，按行名找（需求 0052）。 */
  optionButton(title: string): Locator {
    return this.layer('通用').getByRole('button', { name: title });
  }

  /** 在「通用」的一行下拉框里选一个。 */
  async choose(title: string, option: string): Promise<void> {
    await this.optionButton(title).click(WITHOUT_SCROLLING);
    await this.page.getByRole('menuitemcheckbox', { name: option }).click(WITHOUT_SCROLLING);
  }

  /** 「通用」里一行的分段按钮里的一段，按行名和那一段的字找（需求 0287）。 */
  segment(title: string, option: string): Locator {
    return this.layer('通用')
      .getByRole('radiogroup', { name: title })
      .getByRole('radio', { name: option });
  }

  /** 「快捷键」里一条的键帽那一组，按名字找（需求 0292：只有一层）：字是它的几个键，几个之间写「或」，没键写「不用」。 */
  shortcutKeys(title: string): Locator {
    return this.layer(SHORTCUTS).getByRole('group', { name: `「${title}」的键` });
  }

  /** 开到「快捷键」那一层。 */
  async openShortcuts(): Promise<void> {
    await this.openPage(SHORTCUTS);
  }

  /** 在键帽上原地改：点一条的 `key` 那个键帽换掉它，不给是点「＋」在最后再加一个；等蓝框出来。 */
  async editShortcut(title: string, key?: string): Promise<void> {
    await this.openShortcuts();
    const keys = this.shortcutKeys(title);
    const name = key === undefined ? `给「${title}」再加一个键` : `改「${title}」的 ${key}`;
    await clickInView(keys.getByRole('button', { name, exact: true }));
    await expect(keys.getByText(RECORDING)).toBeVisible();
  }

  /** 点了键帽（同 {@link editShortcut}），按下 `pressed`（Playwright 的写法，如 `Meta+j`）。 */
  async record(title: string, pressed: string, key?: string): Promise<void> {
    await this.editShortcut(title, key);
    await this.page.keyboard.press(pressed);
  }
}

/** 打开页面、接上测试 host、点开设置：要真的存进配置文件的用例从这里开始。 */
export async function openConnectedSettings(
  page: Page,
  host: HostProcess,
): Promise<SettingsUnderTest> {
  await connectHost(page, host);
  const settings = new SettingsUnderTest(page);
  await settings.gearButton.click(WITHOUT_SCROLLING);
  await expect(settings.region).toBeVisible();
  return settings;
}
