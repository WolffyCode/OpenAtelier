// 外壳、菜单、设置页、卡片夹具的样式都跟着外观走（需求 0105）：接真 host 进程，数据目录是临时的
import { expect, test, type Page } from '@playwright/test';
import { FONT_SIZE_LIMITS, LIGHT_THEME_ID } from '@openatelier/sdk';
import type { HostProcess } from '@openatelier/testkit/node';
import { WITHOUT_SCROLLING, WorkbenchPage } from '../canvas-shell/workbench-page.ts';
import { connectHost } from '@openatelier/testkit/e2e';
import { HOST_START_TIMEOUT_MS, startSettingsHost } from '../settings/settings-host.ts';
import { writeConfigFile } from '../settings/config-files.ts';
import { SettingsUnderTest } from '../settings/settings-page.ts';
import { clippedTextsOf, expectAppearance, strayColorsOf } from './token-probes.ts';

test.use({ locale: 'zh-CN' });

const LINKS_RECT = { x: 0, y: 0, w: 468, h: 308 };
const NOTE_RECT = { x: 520, y: 0, w: 468, h: 308 };
const COUNTER_RECT = { x: 520, y: 360, w: 468, h: 228 };
const LINK_TITLE = 'README.md';
const NEW_TAB = '新增页签';
const LINKS_BUTTON = '联动';
const KEYBINDINGS_TAB = '快捷键';
const SEARCH_TEXT = '字';

let host: HostProcess;

test.beforeEach(async () => {
  test.setTimeout(HOST_START_TIMEOUT_MS * 2);
  host = await startSettingsHost();
});

test.afterEach(async () => {
  await host.stop();
});

// 链接页签点开链接以后，东西开进的那张卡
async function openedCardOf(workbench: WorkbenchPage, linksTabId: string): Promise<string> {
  const targetOf = async (): Promise<string | null> => {
    const features = await workbench.jumpFeatures();
    const opened = features.find((each) => each.tabId === linksTabId && each.targetCardId !== null);
    return opened?.targetCardId ?? null;
  };
  await expect.poll(targetOf).not.toBeNull();
  const target = await targetOf();
  if (target === null) {
    throw new Error('点开的链接没有开进哪张卡');
  }
  return target;
}

/**
 * 摆好要查的样子，每摆好一个调一次 `inspect`：画布上一张链接卡、一张便签、一张计数器，点开一个链接出连线；
 * 空白页签的宫格；页签的右键菜单（键盘高亮一项）；链接卡和被它打开的那张卡（底部「开到这张卡的」）的联动面板；
 * 停在联动按钮上的连线；设置页的「通用」「快捷键」和搜索。
 */
async function visitScenes(page: Page, inspect: (scene: string) => Promise<void>): Promise<void> {
  const workbench = new WorkbenchPage(page);
  const links = await workbench.placeCard('alice.test-cards/links', LINKS_RECT);
  const note = await workbench.placeCard('alice.test-cards/note', NOTE_RECT);
  await workbench.placeCard('alice.test-cards/counter', COUNTER_RECT);
  await workbench
    .card(links.cardId)
    .getByRole('button', { name: LINK_TITLE, exact: true })
    .click(WITHOUT_SCROLLING);
  await inspect('画布');

  await workbench.cardButton(note.cardId, NEW_TAB).click(WITHOUT_SCROLLING);
  await inspect('空白页签');

  await page
    .getByRole('tab')
    .first()
    .click({ button: 'right', ...WITHOUT_SCROLLING });
  await expect(workbench.menu).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await inspect('页签的右键菜单');
  await page.keyboard.press('Escape');

  await workbench.cardButton(links.cardId, LINKS_BUTTON).click(WITHOUT_SCROLLING);
  await expect(page.getByRole('dialog', { name: LINKS_BUTTON })).toBeVisible();
  await inspect('联动面板');
  await page.keyboard.press('Escape');
  const opened = await openedCardOf(workbench, links.tabId);
  await workbench.cardButton(opened, LINKS_BUTTON).click(WITHOUT_SCROLLING);
  await expect(page.getByRole('dialog', { name: LINKS_BUTTON })).toBeVisible();
  await inspect('被打开那张卡的联动面板');
  await page.keyboard.press('Escape');
  await workbench.cardButton(links.cardId, LINKS_BUTTON).hover(WITHOUT_SCROLLING);
  await inspect('连线');

  const settings = new SettingsUnderTest(page);
  await settings.gearButton.click(WITHOUT_SCROLLING);
  await expect(settings.region).toBeVisible();
  await inspect('设置「通用」');
  await settings.selectTab(KEYBINDINGS_TAB);
  await inspect('设置「快捷键」');
  await workbench.focusWithoutScrolling(settings.searchBox);
  await page.keyboard.type(SEARCH_TEXT);
  await inspect('设置搜索');
}

test('浅色：外壳、菜单、联动、设置页、卡片夹具的颜色都来自主题令牌，没有写死的残留', async ({
  page,
}) => {
  await writeConfigFile(host, 'appearance', JSON.stringify({ theme: LIGHT_THEME_ID }));
  await connectHost(page, host);
  await expectAppearance(page, { scheme: 'light', uiFontSize: FONT_SIZE_LIMITS.ui.fallback });
  const findings: string[] = [];
  await visitScenes(page, async (scene) => {
    findings.push(...(await strayColorsOf(page)).map((finding) => `${scene}：${finding}`));
  });
  expect(findings).toEqual([]);
});

for (const uiFontSize of [FONT_SIZE_LIMITS.ui.min, FONT_SIZE_LIMITS.ui.max]) {
  test(`界面字号 ${uiFontSize}：外壳、菜单、联动、设置页、卡片夹具里的字都不被切`, async ({
    page,
  }) => {
    await writeConfigFile(
      host,
      'appearance',
      JSON.stringify({ theme: LIGHT_THEME_ID, uiFontSize }),
    );
    await connectHost(page, host);
    await expectAppearance(page, { scheme: 'light', uiFontSize });
    const findings: string[] = [];
    await visitScenes(page, async (scene) => {
      findings.push(...(await clippedTextsOf(page)).map((finding) => `${scene}：${finding}`));
    });
    expect(findings).toEqual([]);
  });
}
