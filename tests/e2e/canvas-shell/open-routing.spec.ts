import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  CARD_GAP,
  CARDS,
  REVEAL_MARGIN,
  WITHOUT_SCROLLING,
  WorkbenchPage,
  type CreatedCard,
  type WorldRect,
} from './workbench-page.ts';

test.use({ locale: 'zh-CN' });

// 需求 0003 页签跳转规则：链接卡的文本、网页出厂都是「新增后固定」、在同一组；视频每次新增，但没有卡片能显示

const KIND = {
  text: 'alice.test-cards/text',
  web: 'alice.test-cards/web',
  video: 'alice.test-cards/video',
} as const;
const LINKS_RECT: WorldRect = { x: 0, y: 0, w: 228, h: 348 };
const SECOND_LINKS_RECT: WorldRect = { x: 280, y: 0, w: 228, h: 348 };
const NOTE_RECT: WorldRect = { x: 800, y: 0, w: 308, h: 308 };
const LINKS_BUTTON = '联动';
const CLOSE_CARD = '关闭这张卡';
const CLOSE_ANYWAY = '仍然关掉';
// 离眼前远得画布不画它（视口外扩 1/4 屏以外）
const FAR_RIGHT_X = 4000;
const SHORT_WINDOW = { width: 1280, height: 480 };
const WINDOW_MARGIN = 8;
// 画布区里两张卡中间的空白处
const BLANK_SPOT = { x: 500, y: 300 };
// 「用户亲手开的」只认最近 1 秒内的真点击、按键（apps/web 的 user-gesture.ts）；等过这一秒，测试脚本发的打开才算后台开的
const PAST_GESTURE_WINDOW_MS = 1100;
const UNREADABLE_ZOOM = 0.4;

interface JumpTab {
  readonly id: string;
  readonly kind: string;
  readonly jump?: Readonly<Record<string, unknown>> | undefined;
}

async function openWorkbench(page: Page): Promise<WorkbenchPage> {
  const workbench = new WorkbenchPage(page);
  await workbench.open();
  return workbench;
}

function linkItem(workbench: WorkbenchPage, cardId: string, title: string): Locator {
  return workbench.card(cardId).getByRole('button', { name: title, exact: true });
}

async function clickLink(workbench: WorkbenchPage, cardId: string, title: string): Promise<void> {
  await linkItem(workbench, cardId, title).click(WITHOUT_SCROLLING);
}

async function tabNamed(workbench: WorkbenchPage, tabId: string): Promise<JumpTab | undefined> {
  const { cards } = await workbench.canvas();
  const tabs: readonly JumpTab[] = cards.flatMap((card) => card.tabs);
  return tabs.find((tab) => tab.id === tabId);
}

/** 链接页签的这种场景现在开到哪张卡；每次新增、还没固定、固定的卡关掉了时是 `undefined`。 */
async function targetCardOf(
  workbench: WorkbenchPage,
  tabId: string,
  kind: string,
): Promise<string | undefined> {
  const features = await workbench.jumpFeatures();
  const feature = features.find((each) => each.tabId === tabId && each.kind === kind);
  return feature?.targetCardId ?? undefined;
}

/** 画布上每张卡里的页签显示的是什么（标题），链接卡除外。 */
async function shownTitles(workbench: WorkbenchPage, linksCardId: string): Promise<string[][]> {
  const { cards } = await workbench.canvas();
  return cards
    .filter((card) => card.id !== linksCardId)
    .map((card) =>
      card.tabs.map((tab) => {
        const params: unknown = tab.kind === 'content' ? tab.params : undefined;
        return typeof params === 'object' && params !== null && 'title' in params
          ? String(params.title)
          : tab.kind;
      }),
    );
}

function panel(page: Page): Locator {
  return page.getByRole('dialog', { name: LINKS_BUTTON });
}

/** 面板里一种功能的那组单选项（按场景 id 找：功能名会变）。 */
function row(page: Page, kind: string): Locator {
  return panel(page).locator(`[data-link-row="${kind}"]`);
}

async function choose(page: Page, kind: string, choice: RegExp): Promise<void> {
  await row(page, kind).getByRole('radio', { name: choice }).click(WITHOUT_SCROLLING);
}

async function openPanel(workbench: WorkbenchPage, cardId: string): Promise<void> {
  await workbench.cardButton(cardId, LINKS_BUTTON).click(WITHOUT_SCROLLING);
  await expect(panel(workbench.page)).toBeVisible();
}

async function placeLinks(workbench: WorkbenchPage): Promise<CreatedCard> {
  return workbench.placeCard(CARDS.links, LINKS_RECT);
}

test.describe('页签跳转规则', () => {
  test('默认新增后固定：第一次新开一张卡固定住，同组的都进这张、各占一个页签；同一个东西开着就切过去', async ({
    page,
  }) => {
    const workbench = await openWorkbench(page);
    const links = await placeLinks(workbench);
    await clickLink(workbench, links.cardId, 'README.md');
    await expect.poll(() => targetCardOf(workbench, links.tabId, KIND.text)).toBeDefined();
    const companion = (await targetCardOf(workbench, links.tabId, KIND.text)) ?? '';
    await expect(page.locator('[class*="_cardFlash_"]')).toHaveCount(1);
    const rect = await workbench.rectOf(companion);
    const size = await workbench.pixelSizeOf({ w: 8, h: 7 });
    expect(rect.w).toBeCloseTo(size.w, 0);
    expect(rect.h).toBeCloseTo(size.h, 0);
    // 新开的卡在眼前这一屏里
    expect(rect.x + rect.w).toBeLessThanOrEqual((await workbench.areaBox()).width);

    await clickLink(workbench, links.cardId, 'openatelier.dev');
    await expect
      .poll(() => shownTitles(workbench, links.cardId))
      .toEqual([['README.md', 'openatelier.dev']]);
    const [readmeTabId, webTabId] = await workbench.tabIdsOf(companion);
    expect((await workbench.cardState(companion)).activeTabId).toBe(webTabId);

    await clickLink(workbench, links.cardId, 'README.md');
    await expect
      .poll(async () => (await workbench.cardState(companion)).activeTabId)
      .toBe(readmeTabId);
    await expect(page.getByText('已开着 · 切过来了')).toBeVisible();
    expect(await shownTitles(workbench, links.cardId)).toEqual([['README.md', 'openatelier.dev']]);
    // 每次按规则打开到它都交代一次 reveal
    await expect
      .poll(() => workbench.tabState(readmeTabId ?? ''))
      .toMatchObject({ revealCount: 2 });
  });

  test('每次新增：每点一次新开一张卡；点的东西画布上已经开着就切过去', async ({ page }) => {
    const workbench = await openWorkbench(page);
    const links = await placeLinks(workbench);
    await openPanel(workbench, links.cardId);
    await choose(page, KIND.web, /每次新增/);
    await expect
      .poll(async () => (await tabNamed(workbench, links.tabId))?.jump)
      .toEqual({
        [KIND.web]: { target: 'new' },
      });
    await expect(panel(page).getByRole('button', { name: '恢复默认' })).toBeVisible();
    await expect(
      page.locator(`[data-link-button="${links.cardId}"]`).locator('..'),
    ).toHaveAttribute('data-changed', 'true');
    await page.keyboard.press('Escape');
    await expect(panel(page)).toHaveCount(0);

    await clickLink(workbench, links.cardId, 'openatelier.dev');
    await expect.poll(() => shownTitles(workbench, links.cardId)).toEqual([['openatelier.dev']]);
    await clickLink(workbench, links.cardId, 'cordis.dev');
    await expect
      .poll(() => shownTitles(workbench, links.cardId))
      .toEqual([['openatelier.dev'], ['cordis.dev']]);
    await clickLink(workbench, links.cardId, 'openatelier.dev');
    await expect(page.getByText('已开着 · 切过来了')).toBeVisible();
    expect(await shownTitles(workbench, links.cardId)).toEqual([
      ['openatelier.dev'],
      ['cordis.dev'],
    ]);
  });

  test('选择已有：面板收起、底部出提示条，点画布上的卡；Esc 只取消点选；指定的卡关掉后再打开，自动改成新增后固定并提示', async ({
    page,
  }) => {
    const workbench = await openWorkbench(page);
    const links = await placeLinks(workbench);
    const note = await workbench.placeCard(CARDS.note, NOTE_RECT);
    await openPanel(workbench, links.cardId);
    await choose(page, KIND.text, /选择已有/);
    await expect(panel(page)).toHaveCount(0);
    await expect(page.getByRole('status').filter({ hasText: '选一张卡' })).toContainText(
      '给 「链接」的「文本」 选一张卡',
    );
    await expect(page.locator(`[data-pick-card="${links.cardId}"]`)).toHaveText('开进这张卡自己');
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-pick-card]')).toHaveCount(0);
    await expect(panel(page)).toBeVisible();
    expect((await tabNamed(workbench, links.tabId))?.jump).toBeUndefined();

    await choose(page, KIND.text, /选择已有/);
    await page.locator(`[data-pick-card="${note.cardId}"]`).click(WITHOUT_SCROLLING);
    await expect
      .poll(async () => (await tabNamed(workbench, links.tabId))?.jump)
      .toEqual({
        [KIND.text]: { target: 'existing', cardId: note.cardId },
      });
    await expect(panel(page)).toBeVisible();
    await expect(row(page, KIND.text)).toContainText('开进选好的那张卡');
    await page.keyboard.press('Escape');

    await clickLink(workbench, links.cardId, 'README.md');
    await expect
      .poll(() => workbench.componentsOf(note.cardId))
      .toEqual([CARDS.note, CARDS.textPage]);

    await workbench.cardButton(note.cardId, CLOSE_CARD).click(WITHOUT_SCROLLING);
    await workbench.confirmDialog
      .getByRole('button', { name: CLOSE_ANYWAY })
      .click(WITHOUT_SCROLLING);
    await expect(workbench.card(note.cardId)).toHaveCount(0);
    await clickLink(workbench, links.cardId, 'design.md');
    await expect(workbench.toast('原来指定的卡已经不在了')).toBeVisible();
    await expect.poll(() => shownTitles(workbench, links.cardId)).toEqual([['design.md']]);
    expect((await tabNamed(workbench, links.tabId))?.jump?.[KIND.text]).toMatchObject({
      target: 'bound',
      autoChanged: true,
    });
    await openPanel(workbench, links.cardId);
    await expect(row(page, KIND.text)).toContainText('已自动改成「新增后固定」');
  });

  test('「新增后跟别的一起固定」：多选清单各组同步；勾上每次新增的就并进来；拆开各进各的卡，再勾回来沿用正在改的那一组的卡', async ({
    page,
  }) => {
    const workbench = await openWorkbench(page);
    const links = await placeLinks(workbench);
    await openPanel(workbench, links.cardId);
    const textWeb = row(page, KIND.text).getByRole('checkbox', { name: /网页/ });
    await expect(row(page, KIND.text).getByRole('radio', { name: /一起固定/ })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await expect(textWeb).toHaveAttribute('aria-checked', 'true');
    // 没有组件能接的视频叫「打开别的内容」，面板里不出现场景 id
    await expect(
      row(page, KIND.text).getByRole('checkbox', { name: /打开别的内容/ }),
    ).toContainText('现在每次新增');
    await expect(panel(page)).not.toContainText('alice.test-cards/');
    await textWeb.click(WITHOUT_SCROLLING);
    await expect(textWeb).toHaveAttribute('aria-checked', 'false');
    await expect(row(page, KIND.web).getByRole('radio', { name: /^新增后固定/ })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(panel(page)).toHaveCount(0);

    await clickLink(workbench, links.cardId, 'README.md');
    await clickLink(workbench, links.cardId, 'openatelier.dev');
    await expect
      .poll(() => shownTitles(workbench, links.cardId))
      .toEqual([['README.md'], ['openatelier.dev']]);
    const textCard = await targetCardOf(workbench, links.tabId, KIND.text);

    await openPanel(workbench, links.cardId);
    await choose(page, KIND.text, /一起固定/);
    await expect(textWeb).toHaveAttribute('aria-checked', 'false');
    await textWeb.click(WITHOUT_SCROLLING);
    await expect(textWeb).toHaveAttribute('aria-checked', 'true');
    await expect(row(page, KIND.web).getByRole('checkbox', { name: /文本/ })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await page.keyboard.press('Escape');
    await clickLink(workbench, links.cardId, 'cordis.dev');
    await expect.poll(() => workbench.tabIdsOf(textCard ?? '').then((ids) => ids.length)).toBe(2);
  });

  test('「新增后跟别的一起固定」能勾别的卡上的功能：两张链接卡的文本开进同一张卡，两边面板都显示一起固定（需求 0150）', async ({
    page,
  }) => {
    const workbench = await openWorkbench(page);
    const first = await placeLinks(workbench);
    const second = await workbench.placeCard(CARDS.links, SECOND_LINKS_RECT);
    await openPanel(workbench, first.cardId);
    // 清单里这张卡的在前（网页、打开别的内容），另一张卡的在后（文本、网页、打开别的内容）
    const mates = row(page, KIND.text).getByRole('checkbox');
    await expect(mates).toHaveCount(5);
    await mates.nth(2).click(WITHOUT_SCROLLING);
    await expect(mates.nth(2)).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('Escape');

    await openPanel(workbench, second.cardId);
    await expect(row(page, KIND.text).getByRole('radio', { name: /一起固定/ })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await expect(row(page, KIND.web).getByRole('radio', { name: /^新增后固定/ })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await page.keyboard.press('Escape');

    await clickLink(workbench, first.cardId, 'README.md');
    await expect.poll(() => targetCardOf(workbench, first.tabId, KIND.text)).toBeDefined();
    const textCard = (await targetCardOf(workbench, first.tabId, KIND.text)) ?? '';
    await clickLink(workbench, second.cardId, 'design.md');
    await expect.poll(() => workbench.tabIdsOf(textCard).then((ids) => ids.length)).toBe(2);
    expect(await targetCardOf(workbench, second.tabId, KIND.text)).toBe(textCard);
  });

  test('面板不出窗口：靠左的卡往右展开，窗口矮时限高、里面滚；点画布空白关，点别的卡的「联动」换成那张卡的', async ({
    page,
  }) => {
    await page.setViewportSize(SHORT_WINDOW);
    const workbench = await openWorkbench(page);
    const links = await placeLinks(workbench);
    const note = await workbench.placeCard(CARDS.note, NOTE_RECT);
    await openPanel(workbench, links.cardId);
    await expect(panel(page)).toHaveAttribute('data-horizontal', 'start');
    await expect(panel(page)).toHaveAttribute('data-vertical', 'below');
    const box = await workbench.boxOf(panel(page));
    expect(box.x).toBeGreaterThanOrEqual(WINDOW_MARGIN);
    expect(box.y + box.height).toBeLessThanOrEqual(SHORT_WINDOW.height - WINDOW_MARGIN + 1);
    const list = panel(page).locator('[class*="_panelList_"]');
    expect(await list.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(
      true,
    );

    await workbench.cardButton(note.cardId, LINKS_BUTTON).click(WITHOUT_SCROLLING);
    await expect(workbench.cardButton(note.cardId, LINKS_BUTTON)).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    await expect(panel(page)).toContainText('这张卡不会打开别的东西');
    await workbench.canvasArea.click({ ...WITHOUT_SCROLLING, position: BLANK_SPOT });
    await expect(panel(page)).toHaveCount(0);
  });

  test('连线：停在联动按钮上画进出这张卡的线、目标卡描边、发起页签亮小点；按住 ⌥ 画全部，松开就没了', async ({
    page,
  }) => {
    const workbench = await openWorkbench(page);
    const links = await placeLinks(workbench);
    await clickLink(workbench, links.cardId, 'README.md');
    await expect.poll(() => targetCardOf(workbench, links.tabId, KIND.text)).toBeDefined();
    const companion = (await targetCardOf(workbench, links.tabId, KIND.text)) ?? '';
    const line = page.locator(`[data-link-from="${links.tabId}"][data-link-to="${companion}"]`);
    // 刚按规则打开过的那条先闪一下，闪完了不画
    await expect(line).toHaveAttribute('data-flash', 'true');
    await expect(line).toHaveCount(0);

    // 停上去经同步鼠标：先等卡停稳再量按钮的位置，页面真收到了这次移动才往下（见 docs/testing.md 的端到端纪律）；
    // locator.hover 不核对，WebKit 漏收移动时只会在 5 秒后报「没画线」
    const linksButton = await workbench.centerOf(workbench.cardButton(links.cardId, LINKS_BUTTON));
    await workbench.mouse.move(linksButton.x, linksButton.y);
    await expect(line).toHaveCount(1);
    await expect(page.locator(`[data-link-target="${companion}"]`)).toHaveCount(1);
    await expect(page.locator(`[data-link-source="${links.tabId}"]`)).toHaveCount(1);
    const closeButton = await workbench.centerOf(workbench.cardButton(companion, CLOSE_CARD));
    await workbench.mouse.move(closeButton.x, closeButton.y);
    await expect(line).toHaveCount(0);

    await page.keyboard.down('Alt');
    await expect(line).toHaveCount(1);
    await page.keyboard.up('Alt');
    await expect(line).toHaveCount(0);
  });

  test('关有联动的卡先确认关联着谁、被谁关联；没联动的直接关；只关一个页签不弹', async ({
    page,
  }) => {
    const workbench = await openWorkbench(page);
    const links = await placeLinks(workbench);
    await clickLink(workbench, links.cardId, 'README.md');
    await clickLink(workbench, links.cardId, 'openatelier.dev');
    await expect
      .poll(() => shownTitles(workbench, links.cardId))
      .toEqual([['README.md', 'openatelier.dev']]);
    const companion = (await targetCardOf(workbench, links.tabId, KIND.text)) ?? '';

    const [readmeTabId] = await workbench.tabIdsOf(companion);
    const readmeTab = workbench.tabButton(readmeTabId ?? '');
    // 界面字号 16 时两个页签摆不下，页签条滚到了当前那个（需求 0105）。等卡进完场（不然页签条还在变宽，
    // 又会滚回当前页签），再只把页签条滚到它，不动画布
    await workbench.boxOf(readmeTab);
    await readmeTab.evaluate((element) => {
      const strip = element.parentElement;
      if (strip !== null) {
        strip.scrollLeft +=
          element.getBoundingClientRect().left - strip.getBoundingClientRect().left;
      }
    });
    await readmeTab.getByRole('button', { name: /关闭页签/ }).click(WITHOUT_SCROLLING);
    await expect(workbench.confirmDialog).toHaveCount(0);
    await expect.poll(() => workbench.tabIdsOf(companion).then((ids) => ids.length)).toBe(1);

    await workbench.cardButton(companion, CLOSE_CARD).click(WITHOUT_SCROLLING);
    await expect(workbench.confirmDialog).toContainText('被这些关联');
    await workbench.confirmDialog.getByRole('button', { name: '取消' }).click(WITHOUT_SCROLLING);
    await expect(workbench.card(companion)).toHaveCount(1);

    await workbench.cardButton(links.cardId, CLOSE_CARD).click(WITHOUT_SCROLLING);
    await expect(workbench.confirmDialog).toContainText('它关联着');
    await workbench.confirmDialog
      .getByRole('button', { name: CLOSE_ANYWAY })
      .click(WITHOUT_SCROLLING);
    await expect(workbench.card(links.cardId)).toHaveCount(0);

    // 只剩它自己了，没有联动，直接关
    await workbench.cardButton(companion, CLOSE_CARD).click(WITHOUT_SCROLLING);
    await expect(workbench.confirmDialog).toHaveCount(0);
    await expect(workbench.card(companion)).toHaveCount(0);
  });

  test('固定住的卡关掉后再打开就新开一张重新固定、不提示；规则跟着页签走；目标卡并进别的卡后改指向接收的卡', async ({
    page,
  }) => {
    const workbench = await openWorkbench(page);
    const links = await placeLinks(workbench);
    const note = await workbench.placeCard(CARDS.note, NOTE_RECT);
    await clickLink(workbench, links.cardId, 'README.md');
    await expect.poll(() => targetCardOf(workbench, links.tabId, KIND.text)).toBeDefined();
    const first = (await targetCardOf(workbench, links.tabId, KIND.text)) ?? '';

    await workbench.dispatchCanvas('closeCard', { cardId: first });
    await clickLink(workbench, links.cardId, 'README.md');
    // 卡一关开到的卡马上就没了（undefined），要等到新开一张、重新固定住
    const isRepinned = async (): Promise<boolean> => {
      const target = await targetCardOf(workbench, links.tabId, KIND.text);
      return target !== undefined && target !== first;
    };
    await expect.poll(isRepinned).toBe(true);
    await expect(workbench.toast(/./)).toHaveCount(0);
    const second = (await targetCardOf(workbench, links.tabId, KIND.text)) ?? '';

    await workbench.dispatchCanvas('mergeCards', {
      sourceCardId: second,
      targetCardId: note.cardId,
    });
    await expect.poll(() => targetCardOf(workbench, links.tabId, KIND.text)).toBe(note.cardId);
    await clickLink(workbench, links.cardId, 'openatelier.dev');
    await expect
      .poll(() => workbench.componentsOf(note.cardId))
      .toEqual([CARDS.note, CARDS.textPage, CARDS.webPage]);

    // 页签拖进它固定的那张卡：解除固定，不提示
    await workbench.dispatchCanvas('moveTab', {
      tabId: links.tabId,
      to: { kind: 'card', cardId: note.cardId },
    });
    // 再打开时不开进它自己这张：新开一张，整组改指向新卡，不提示（需求 0150）
    await workbench.dispatchTab(links.tabId, 'open', { kind: KIND.text, title: 'design.md' });
    await expect.poll(() => targetCardOf(workbench, links.tabId, KIND.text)).not.toBe(note.cardId);
    const third = (await targetCardOf(workbench, links.tabId, KIND.text)) ?? '';
    expect(await workbench.componentsOf(third)).toEqual([CARDS.textPage]);
    expect(await targetCardOf(workbench, links.tabId, KIND.web)).toBe(third);
    await expect(workbench.toast(/./)).toHaveCount(0);
  });

  test('同一张卡里两个链接页签各配各的；页签右键的联动设置只管它自己；恢复默认只清它改过的', async ({
    page,
  }) => {
    const workbench = await openWorkbench(page);
    const links = await placeLinks(workbench);
    const secondTabId = await workbench.addTab(links.cardId, CARDS.links);

    await openPanel(workbench, links.cardId);
    await expect(panel(page).locator('[data-link-section]')).toHaveCount(2);
    await page.keyboard.press('Escape');

    await workbench.tabButton(secondTabId).click({ ...WITHOUT_SCROLLING, button: 'right' });
    await workbench.menu.getByRole('menuitem', { name: '联动设置…' }).click(WITHOUT_SCROLLING);
    await expect(panel(page)).toHaveAttribute('data-link-panel', 'tab');
    await choose(page, KIND.web, /每次新增/);
    await expect
      .poll(async () => (await tabNamed(workbench, secondTabId))?.jump)
      .toEqual({
        [KIND.web]: { target: 'new' },
      });
    expect((await tabNamed(workbench, links.tabId))?.jump).toBeUndefined();
    await panel(page).getByRole('button', { name: '恢复默认' }).click(WITHOUT_SCROLLING);
    await expect.poll(async () => (await tabNamed(workbench, secondTabId))?.jump).toEqual({});
    await page.keyboard.press('Escape');

    // 两个页签各自固定各自的卡
    await clickLink(workbench, links.cardId, 'README.md');
    await workbench.tabButton(links.tabId).click(WITHOUT_SCROLLING);
    await clickLink(workbench, links.cardId, 'README.md');
    await expect.poll(() => targetCardOf(workbench, links.tabId, KIND.text)).toBeDefined();
    await expect.poll(() => targetCardOf(workbench, secondTabId, KIND.text)).toBeDefined();
    expect(await targetCardOf(workbench, links.tabId, KIND.text)).not.toBe(
      await targetCardOf(workbench, secondTabId, KIND.text),
    );
  });

  test('没声明过的场景被拒并在控制台报错；没有卡片能显示的提示一下、什么都不开', async ({
    page,
  }) => {
    const workbench = await openWorkbench(page);
    const links = await placeLinks(workbench);
    expect(
      await workbench.dispatchTab(links.tabId, 'open', {
        kind: 'alice.test-cards/other',
        title: 'x',
      }),
    ).toEqual({
      status: 'rejected',
      reason: 'undeclared-kind',
    });
    expect((await workbench.errors()).some((message) => message.includes('打开请求被拒了'))).toBe(
      true,
    );
    await clickLink(workbench, links.cardId, 'demo.mp4');
    await expect(workbench.toast('没有能显示它的卡片')).toBeVisible();
    expect((await workbench.canvas()).cards).toHaveLength(1);
  });

  test('后台画布发起的打开落在它自己那张画布上，不切画布，浮岛的画布按钮和列表那一行有提示点，切过去就消失', async ({
    page,
  }) => {
    const workbench = await openWorkbench(page);
    const links = await placeLinks(workbench);
    const firstCanvasId = (await workbench.canvasList()).activeCanvasId;
    await workbench.dispatchCanvasList('createCanvas', { name: '画布 2', icon: 'house' });
    await expect
      .poll(async () => (await workbench.canvasList()).activeCanvasId)
      .not.toBe(firstCanvasId);
    const secondCanvasId = (await workbench.canvasList()).activeCanvasId;

    expect(
      await workbench.dispatchTab(links.tabId, 'open', { kind: KIND.text, title: 'README.md' }),
    ).toMatchObject({
      status: 'opened',
    });
    expect((await workbench.canvasList()).activeCanvasId).toBe(secondCanvasId);
    expect((await workbench.canvas(firstCanvasId ?? undefined)).cards).toHaveLength(2);
    // 浮岛的画布按钮上出蓝点，画布列表那一行也有（需求 0196）
    await expect(page.locator('[data-canvas-hint-elsewhere]')).toBeVisible();
    await workbench.openCanvasList();
    await expect(page.locator(`[data-canvas-hint="${firstCanvasId}"]`)).toBeVisible();
    await page
      .locator(`[data-canvas-id="${firstCanvasId}"]`)
      .getByRole('button')
      .first()
      .click(WITHOUT_SCROLLING);
    await expect(page.locator('[data-canvas-hint-elsewhere]')).toHaveCount(0);
  });

  test('目标卡在视口外时镜头挪过去；有卡临时放大着、目标是别的卡时先还原放大', async ({ page }) => {
    const workbench = await openWorkbench(page);
    const links = await placeLinks(workbench);
    await clickLink(workbench, links.cardId, 'README.md');
    await expect.poll(() => targetCardOf(workbench, links.tabId, KIND.text)).toBeDefined();
    const companion = (await targetCardOf(workbench, links.tabId, KIND.text)) ?? '';
    const far = { x: FAR_RIGHT_X, y: 0, w: 308, h: 268 };
    await workbench.dispatchCanvas('moveCard', { cardId: companion, rect: far });
    // 挪到这么远，画布就不画它了，先藏着（需求 0023、0193）：按模型看它到了没有
    await expect.poll(() => workbench.rectOf(companion)).toEqual(far);
    await expect(workbench.card(companion)).toHaveAttribute('data-parked', 'true');
    expect((await workbench.camera()).x).toBe(0);
    await clickLink(workbench, links.cardId, 'openatelier.dev');
    await expect.poll(async () => (await workbench.camera()).x).toBeGreaterThan(0);
    await expect(workbench.card(companion)).toBeInViewport();

    await workbench.dispatchCanvas('maximizeCard', { cardId: companion });
    await workbench.dispatchTab(links.tabId, 'open', { kind: KIND.text, title: 'README.md' });
    await workbench.dispatchCanvas('maximizeCard', { cardId: links.cardId });
    await workbench.dispatchTab(links.tabId, 'open', { kind: KIND.web, title: 'cordis.dev' });
    await expect.poll(async () => (await workbench.canvas()).maximizedCardId).toBeNull();
  });
});

test.describe('新卡放哪、镜头跟随、边缘提示（需求 0190）', () => {
  test('每次新增：接连点开的几张卡在链接卡右边排成一行、都不叠，镜头跟到最后一张；缩到看不清时再点，镜头回 100% 把它摆在正中', async ({
    page,
  }) => {
    const workbench = await openWorkbench(page);
    const links = await placeLinks(workbench);
    await openPanel(workbench, links.cardId);
    await choose(page, KIND.text, /每次新增/);
    await choose(page, KIND.web, /每次新增/);
    await page.keyboard.press('Escape');
    await expect(panel(page)).toHaveCount(0);
    const titles = ['README.md', 'design.md', 'openatelier.dev', 'cordis.dev'];
    for (const [index, title] of titles.entries()) {
      await clickLink(workbench, links.cardId, title);
      await expect.poll(async () => (await workbench.canvas()).cards.length).toBe(index + 2);
    }
    const opened = (await workbench.canvas()).cards.filter((card) => card.id !== links.cardId);
    let left = LINKS_RECT.x + LINKS_RECT.w;
    for (const card of opened) {
      expect(card.rect.x).toBe(left + CARD_GAP);
      expect(card.rect.y).toBe(LINKS_RECT.y);
      left = card.rect.x + card.rect.w;
    }
    await workbench.expectNoOverlap();
    // 最后一张在视口外开出来，镜头挪最少的距离把它整个露出来：右边留一圈边
    const last = opened.at(-1)?.rect;
    if (last === undefined) {
      throw new Error('该开出四张卡');
    }
    const area = await workbench.areaBox();
    await expect
      .poll(async () => (await workbench.camera()).x)
      .toBeCloseTo(last.x + last.w + REVEAL_MARGIN - area.width, 0);

    await workbench.setCamera({ x: 0, y: 0, zoom: UNREADABLE_ZOOM });
    // 缩成这样卡里点不了：按一下键当这一下手势，紧接着让链接卡打开（已开着的 README.md 切过去）
    await page.keyboard.press('Shift');
    await workbench.dispatchTab(links.tabId, 'open', { kind: KIND.text, title: 'README.md' });
    const readme = opened[0]?.rect;
    if (readme === undefined) {
      throw new Error('该有 README.md 那张卡');
    }
    await expect.poll(async () => (await workbench.camera()).zoom).toBe(1);
    // 画布区高可能带小数，镜头读回来只留 6 位有效数字：位置比到 0.005 像素
    const centered = await workbench.camera();
    expect(centered.x).toBeCloseTo(readme.x + readme.w / 2 - area.width / 2, 2);
    expect(centered.y).toBeCloseTo(readme.y + readme.h / 2 - area.height / 2, 2);
  });

  test('后台开的、新卡不在眼前：镜头不动，画布边上朝它出胶囊；点胶囊飞过去，胶囊消失', async ({
    page,
  }) => {
    const workbench = await openWorkbench(page);
    const links = await placeLinks(workbench);
    const away = { x: -3000, y: 0, zoom: 1 };
    await workbench.setCamera(away);
    await page.waitForTimeout(PAST_GESTURE_WINDOW_MS);
    await workbench.dispatchTab(links.tabId, 'open', { kind: KIND.text, title: 'README.md' });
    const beacon = page.getByRole('button', { name: '新开了「README.md」' });
    await expect(beacon).toBeVisible();
    expect(await workbench.camera()).toEqual(away);
    // 新卡在链接卡右边，也就是镜头的右边：胶囊贴着画布区右边
    const area = await workbench.areaBox();
    const pill = await workbench.boxOf(beacon);
    expect(pill.x + pill.width).toBeGreaterThan(area.x + area.width * (3 / 4));
    await beacon.click(WITHOUT_SCROLLING);
    await expect(beacon).toHaveCount(0);
    const companion = (await targetCardOf(workbench, links.tabId, KIND.text)) ?? '';
    await expect(workbench.card(companion)).toBeInViewport();
  });
});
