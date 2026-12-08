import { expect, type Locator, type Page } from '@playwright/test';
import type { HostProcess } from '@openatelier/testkit/node';
import { WITHOUT_SCROLLING, WorkbenchPage } from '../canvas-shell/workbench-page.ts';
import { connectHost } from '../file-picker/picker-page.ts';
import { TEST_SETTINGS_PLUGIN, disablePluginsInFile, expectPluginState } from './plugins-host.ts';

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

  /** 「通用」里一行的下拉框，按行名找（需求 0052）。 */
  optionButton(title: string): Locator {
    return this.card('通用').getByRole('button', { name: title });
  }

  /** 在「通用」的一行里选一个。 */
  async choose(title: string, option: string): Promise<void> {
    await this.optionButton(title).click(WITHOUT_SCROLLING);
    await this.page.getByRole('menuitemcheckbox', { name: option }).click(WITHOUT_SCROLLING);
  }

  /** 「快捷键」里一处的表上，一条的键那一格（点它展开改键，需求 0081）。 */
  shortcutRow(owner: string, title: string): Locator {
    return this.card(owner).getByRole('button', { name: `改「${title}」的键` });
  }

  /** 从速查点开一处的表，等整排停下。 */
  async openShortcuts(owner: string): Promise<void> {
    await this.selectTab('快捷键');
    await this.card('快捷键')
      .getByRole('button', { name: owner, exact: true })
      .click(WITHOUT_SCROLLING);
    await expect(this.card(owner)).toBeVisible();
    await this.settled();
  }

  /** 在一处的表里展开改一条，返回展开的那一段。 */
  async editShortcut(owner: string, title: string): Promise<Locator> {
    await this.openShortcuts(owner);
    await this.shortcutRow(owner, title).click(WITHOUT_SCROLLING);
    const editor = this.card(owner).getByRole('group', { name: `改「${title}」的键` });
    await expect(editor).toBeVisible();
    return editor;
  }

  /** 在展开的改键里点「再加一个键」，按下这个键。 */
  async record(editor: Locator, key: string): Promise<void> {
    await editor.getByRole('button', { name: '再加一个键' }).click(WITHOUT_SCROLLING);
    await expect(editor.getByText('按下想用的键，Esc 取消')).toBeVisible();
    await this.page.keyboard.press(key);
  }

  /** 手改 `config/plugins.json` 把设置夹具页签插件停用，等页面上它的页签没了（需求 0111）。 */
  async disableFixtureTabs(host: HostProcess): Promise<void> {
    await disablePluginsInFile(host, [TEST_SETTINGS_PLUGIN]);
    await expectPluginState(this.page, TEST_SETTINGS_PLUGIN, 'disabled');
  }

  /** 手改 `config/plugins.json` 去掉停用，等页面上它的页签出来。 */
  async enableFixtureTabs(host: HostProcess): Promise<void> {
    await disablePluginsInFile(host, []);
    await expectPluginState(this.page, TEST_SETTINGS_PLUGIN, 'running');
  }
}

/** 打开页面、接上测试 host、点开设置：要真的存进配置文件的用例从这里开始。 */
export async function openConnectedSettings(
  page: Page,
  host: HostProcess,
): Promise<SettingsUnderTest> {
  await connectHost(page, host);
  const settings = new SettingsUnderTest(page);
  await settings.railButton.click(WITHOUT_SCROLLING);
  await expect(settings.region).toBeVisible();
  return settings;
}
