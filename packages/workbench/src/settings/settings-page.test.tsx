import type { SettingsTabBadge } from '@openatelier/client-core';
import '@openatelier/ui/theme.css';
import { describe, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import {
  activeCanvasOf,
  cameraOnScreen,
  canvasArea,
  cardElement,
  cardLocator,
  placeCard,
} from '../testing.tsx';
import {
  FORM_FIELD,
  FORM_ROW,
  FORM_TITLE,
  layoutTab,
  NOWHERE_ITEM,
  renderWithSettings,
  searchBox,
  settingsButton,
  settingsCard,
  settingsCardTitles,
  settingsRegion,
  settingsTabButton,
} from './settings-testing.tsx';

const CARD_GAP = 12;
const NAV_WIDTH = 212;
const canvasRegion = page.getByRole('region', { name: '画布' });
// 浮岛上的画布按钮；设置开着时它换成「回到「画布 1」」（需求 0196）
const canvasButton = page.getByRole('button', { name: '画布列表' });
const backButton = page.getByRole('button', { name: '回到「画布 1」' });

async function openSettings() {
  const rendered = await renderWithSettings();
  await userEvent.click(settingsButton);
  await expect.element(settingsRegion).toBeVisible();
  await panelArrived();
  return rendered;
}

/** 等设置面板从齿轮长完：长的时候在变大，量出来的位置是半路上的。 */
async function panelArrived(): Promise<void> {
  const panel = settingsRegion.element().closest('[role="dialog"]');
  const animations = panel?.getAnimations() ?? [];
  await Promise.all(animations.map((animation) => animation.finished));
}

/** 开到「层级」页签，再点几下往右开。 */
async function openLevels(...names: readonly string[]) {
  const rendered = await openSettings();
  await userEvent.click(settingsTabButton('层级'));
  await expect.element(settingsCard('甲')).toBeVisible();
  let path = '甲';
  for (const name of names) {
    await userEvent.click(settingsCard(path).getByRole('button', { name, exact: true }));
    path += name;
    await expect.element(settingsCard(path)).toBeVisible();
  }
  return rendered;
}

/** 等整排滚到这张最右边的卡：它的右边离页边 12。 */
async function settledAtLastCard(title: string): Promise<void> {
  await expect.poll(() => rightGapOf(title)).toBe(CARD_GAP);
}

/** 这张卡的右边离页边多远（整张露出来、右边留好间距时是 12）。 */
function rightGapOf(title: string): number {
  const region = settingsRegion.element().getBoundingClientRect();
  return Math.round(region.right - settingsCard(title).element().getBoundingClientRect().right);
}

/** 等卡都进完场：进场时在挪、在变大，量出来的位置是半路上的。 */
async function cardsArrived(): Promise<void> {
  const animations = settingsRegion.element().getAnimations({ subtree: true });
  await Promise.all(animations.map((animation) => animation.finished));
}

/** 按一个键，返回它有没有被截下（不交给浏览器和 Mac 客户端的默认菜单）。 */
function isIntercepted(key: string, code: string): boolean {
  const target = document.activeElement ?? document.body;
  const event = new KeyboardEvent('keydown', {
    key,
    code,
    metaKey: true,
    bubbles: true,
    cancelable: true,
  });
  target.dispatchEvent(event);
  return event.defaultPrevented;
}

describe('打开和离开设置（需求 0048）', () => {
  test('点设置浮出设置面板：背后的画布还在、点不到也走不进；浮岛上齿轮亮着、画布按钮换成返回；再点一次回来', async () => {
    await openSettings();
    expect(canvasArea().closest('[inert]')).not.toBeNull();
    expect(settingsRegion.element().closest('[role="dialog"]')).not.toBeNull();
    await expect.element(settingsButton).toHaveAttribute('aria-current', 'true');
    await expect.element(backButton).toBeVisible();
    await expect.element(canvasButton).not.toBeInTheDocument();
    expect(settingsCardTitles()).toEqual([FORM_TITLE]);

    await userEvent.click(settingsButton);
    await expect.element(canvasRegion).toBeVisible();
    await expect.element(settingsRegion).not.toBeInTheDocument();
    await expect.element(canvasButton).toHaveTextContent('画布 1');
    await expect.element(settingsButton).toHaveAttribute('aria-current', 'false');
  });

  test('⌘, 打开、光标在搜索框里，再按一次回来；Esc、点画布也回来', async () => {
    await renderWithSettings();
    await userEvent.keyboard('{Meta>},{/Meta}');
    await expect.element(settingsRegion).toBeVisible();
    await expect.element(searchBox).toHaveFocus();
    await userEvent.keyboard('{Meta>},{/Meta}');
    await expect.element(canvasRegion).toBeVisible();

    // 点图标打开的，光标不动
    await userEvent.click(settingsButton);
    await expect.element(settingsRegion).toBeVisible();
    await expect.element(searchBox).not.toHaveFocus();
    await userEvent.keyboard('{Escape}');
    await expect.element(canvasRegion).toBeVisible();

    await userEvent.click(settingsButton);
    await expect.element(settingsRegion).toBeVisible();
    await userEvent.click(backButton);
    await expect.element(canvasRegion).toBeVisible();
  });

  test('一张画布都没有时也能打开，回来还是「还没有画布」', async () => {
    const { runtime } = await renderWithSettings();
    const { activeCanvasId } = runtime.canvasList.getState();
    if (activeCanvasId === null) {
      throw new Error('没有画布');
    }
    await runtime.canvasList.dispatch('deleteCanvas', { canvasId: activeCanvasId });
    await userEvent.keyboard('{Meta>},{/Meta}');
    await expect.element(settingsRegion).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await expect.element(page.getByText('还没有画布')).toBeVisible();
  });

  test('设置开着时浮岛只留返回和亮着的齿轮（需求 0196）：点「回到「画布 1」」回到画布', async () => {
    await openSettings();
    const island = page.getByRole('toolbar', { name: '浮岛' });
    await expect
      .element(island.getByRole('button', { name: '设置' }))
      .toHaveAttribute('aria-current', 'true');
    expect(island.getByRole('button', { name: '画布列表' }).elements()).toEqual([]);
    await userEvent.click(island.getByRole('button', { name: '回到「画布 1」' }));
    await expect.element(canvasRegion).toBeVisible();
  });

  test('回到画布时镜头一个像素不差，卡里没发的字都在，焦点还在那张卡上', async () => {
    const { runtime } = await renderWithSettings();
    const cardId = await placeCard(runtime, { x: 132, y: 12, w: 228, h: 308 });
    await placeCard(runtime, { x: 1212, y: 12, w: 228, h: 308 });
    await userEvent.click(cardLocator(cardId).getByRole('textbox'));
    await userEvent.keyboard('还没发的字');
    // 指针在选中的卡的内容上，滚轮归内容：在空白处滚，画布才平移
    const panned = { deltaX: 47, deltaY: 13 };
    canvasArea().dispatchEvent(
      new WheelEvent('wheel', { bubbles: true, cancelable: true, ...panned }),
    );
    expect(cameraOnScreen()).toMatchObject({ x: 47, y: 13 });
    await userEvent.keyboard('{Meta>},{/Meta}');
    await expect.element(settingsRegion).toBeVisible();
    await userEvent.keyboard('{Meta>},{/Meta}');
    await expect.element(cardLocator(cardId).getByRole('textbox')).toHaveValue('还没发的字');
    expect(cameraOnScreen()).toMatchObject({ x: 47, y: 13 });
    await expect.poll(() => document.activeElement).toBe(cardElement(cardId));
  });

  test('离开再回来还在原来的页签、开着原来的卡', async () => {
    await openLevels('乙');
    await userEvent.click(settingsButton);
    await expect.element(canvasRegion).toBeVisible();
    await userEvent.click(settingsButton);
    await expect.element(settingsCard('甲乙')).toBeVisible();
    expect(settingsCardTitles()).toEqual(['层级', '甲', '甲乙']);
    await expect.element(settingsTabButton('层级')).toHaveAttribute('aria-current', 'true');
  });
});

describe('左边第一张卡', () => {
  test('分系统、组件两组；没有组件登记时写「暂时为空」，装上、卸掉插件时跟着变', async () => {
    const { installPluginTab } = await openSettings();
    const nav = page.getByRole('navigation', { name: '设置页签' });
    expect(
      nav
        .getByRole('heading')
        .elements()
        .map((each) => each.textContent),
    ).toEqual(['系统', '组件']);
    const titles = () =>
      nav
        .getByRole('button')
        .elements()
        .map((each) => each.textContent);
    expect(titles()).toEqual(['通用', '层级']);
    await expect.element(nav.getByText('暂时为空')).toBeVisible();

    const uninstall = await installPluginTab(layoutTab);
    await expect.element(settingsTabButton('需求看板')).toBeVisible();
    expect(titles()).toEqual(['通用', '层级', '需求看板']);
    await expect.element(nav.getByText('暂时为空')).not.toBeInTheDocument();

    await userEvent.click(settingsTabButton('需求看板'));
    await expect.element(settingsTabButton('需求看板')).toHaveAttribute('aria-current', 'true');
    await uninstall();
    await expect.element(settingsTabButton('通用')).toHaveAttribute('aria-current', 'true');
    expect(titles()).toEqual(['通用', '层级']);
    expect(settingsCardTitles()).toEqual([FORM_TITLE]);
  });
});

/** 一个能改的角标信号源。 */
function badgeSource(initial: SettingsTabBadge | null) {
  let current = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => current,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set(next: SettingsTabBadge | null) {
      current = next;
      listeners.forEach((listener) => listener());
    },
  };
}

const gearDot = () => settingsButton.element().querySelector('[data-settings-badge]');
const alertMark = () => settingsTabButton('需求看板').getByRole('img', { name: '有问题要看' });

function tabText(title: string): string | null {
  return settingsTabButton(title).element().textContent;
}

describe('系统页签的角标（需求 0235）', () => {
  test('数字画在页签名后面，出问题换成红点，没有就不画；浮岛齿轮跟着出小点，有红点是红的；搜索时让给命中数', async () => {
    const { runtime } = await renderWithSettings();
    const badge = badgeSource({ kind: 'count', count: 2 });
    runtime.settingsTabs.registerSystem({ definition: layoutTab, order: 99, badge });
    // 信号源每次现做一个新对象也只画一次，不会一直重画
    const unregisterFresh = runtime.settingsTabs.registerSystem({
      definition: { ...layoutTab, id: 'alice.board/fresh-badge', title: '新对象' },
      order: 100,
      badge: { get: () => ({ kind: 'count', count: 5 }), subscribe: () => () => undefined },
    });
    await expect.poll(() => gearDot()?.getAttribute('data-settings-badge')).toBe('count');
    await userEvent.click(settingsButton);
    await expect.poll(() => tabText('需求看板')).toBe('需求看板2');
    expect(tabText('通用')).toBe('通用');
    expect(tabText('新对象')).toBe('新对象5');

    badge.set({ kind: 'alert' });
    await expect.element(alertMark()).toBeVisible();
    expect(tabText('需求看板')).toBe('需求看板');
    expect(gearDot()?.getAttribute('data-settings-badge')).toBe('alert');
    expect(getComputedStyle(gearDot() ?? document.body).backgroundColor).toBe(
      getComputedStyle(alertMark().element()).backgroundColor,
    );

    await userEvent.fill(searchBox, '需求');
    await expect.element(alertMark()).not.toBeInTheDocument();
    await userEvent.fill(searchBox, '');
    await expect.element(alertMark()).toBeVisible();

    badge.set(null);
    await expect.element(alertMark()).not.toBeInTheDocument();
    expect(gearDot()?.getAttribute('data-settings-badge')).toBe('count');
    unregisterFresh();
    await expect.poll(gearDot).toBeNull();
  });
});

describe('一排固定的卡', () => {
  test('跟画布的卡同一个框，离四边和彼此都是 12；没有顶部栏和缩放把手，最右边那张撑到右边（需求 0081）', async () => {
    await openSettings();
    const region = settingsRegion.element().getBoundingClientRect();
    const card = settingsCard(FORM_TITLE).element();
    // 卡进场时从左边滑进来一点
    await cardsArrived();
    const box = card.getBoundingClientRect();
    expect(box.left - region.left).toBe(CARD_GAP + NAV_WIDTH + CARD_GAP);
    expect(box.top - region.top).toBe(CARD_GAP);
    expect(region.bottom - box.bottom).toBe(CARD_GAP);
    expect(region.right - box.right).toBe(CARD_GAP);
    // 设置区铺满面板里面：左边贴着面板的内沿
    const panel = settingsRegion.element().closest('[role="dialog"]');
    expect(panel).not.toBeNull();
    expect(region.left).toBe((panel?.getBoundingClientRect().left ?? 0) + (panel?.clientLeft ?? 0));
    expect(card.querySelector('header[data-card-header]')).toBeNull();
    expect(card.querySelector('[data-edge]')).toBeNull();
    expect(settingsCard(FORM_TITLE).getByRole('button').elements()).toHaveLength(0);
  });

  test('左右两列、一列里上下两张，照页签写的摆；视图出错只有那一张提示', async () => {
    const { installPluginTab } = await openSettings();
    await installPluginTab(layoutTab);
    await userEvent.click(settingsTabButton('需求看板'));
    await expect.element(settingsCard('出错的视图')).toBeVisible();
    expect(settingsCardTitles()).toEqual([FORM_TITLE, '出错的视图', '层级']);
    await cardsArrived();
    const left = settingsCard(FORM_TITLE).element().getBoundingClientRect();
    const top = settingsCard('出错的视图').element().getBoundingClientRect();
    const bottom = settingsCard('层级').element().getBoundingClientRect();
    expect(top.left).toBe(left.right + CARD_GAP);
    expect(bottom.left).toBe(top.left);
    expect(bottom.top).toBe(top.bottom + CARD_GAP);
    expect(bottom.height).toBe(top.height);
    await expect.element(settingsCard('出错的视图').getByText('内容出错了')).toBeVisible();
    expect(page.getByText('内容出错了').elements()).toHaveLength(1);
    await expect.element(settingsCard('层级').getByRole('button', { name: '甲' })).toBeVisible();
  });

  test('一直往右开：新开的滚进视野、右边留出 12，第一张卡一直钉在左边；当前项标出来', async () => {
    await openLevels('乙', '丙', '甲', '乙');
    await settledAtLastCard('甲乙丙甲乙');
    const region = settingsRegion.element().getBoundingClientRect();
    const nav = page.getByRole('navigation', { name: '设置页签' }).element();
    expect(Math.round(nav.getBoundingClientRect().left - region.left)).toBeLessThanOrEqual(
      CARD_GAP + 1,
    );
    await expect
      .element(settingsCard('甲').getByRole('button', { name: '乙', exact: true }))
      .toHaveAttribute('aria-current', 'true');
    expect(settingsCardTitles()).toHaveLength(6);

    // 前面的卡被第一张盖住了，滚回去再点：后面的全换掉
    await userEvent.keyboard('{Escape}{Escape}{Escape}');
    await expect.element(settingsCard('甲乙')).toBeVisible();
    await userEvent.click(settingsCard('层级').getByRole('button', { name: '丙', exact: true }));
    await expect.poll(settingsCardTitles).toEqual(['层级', '丙']);
  });

  test('开新卡滚到一半被打断（比如马上在里面打字，浏览器为露出输入框自己滚了一下）：停下以后补到整张露出来（需求 0257）', async () => {
    await openLevels('乙', '丙', '甲');
    await settledAtLastCard('甲乙丙甲');
    const deck = document.querySelector('[data-settings-column]')?.parentElement;
    if (deck === null || deck === undefined) {
      throw new Error('设置页里没有那一排卡');
    }
    const before = deck.scrollLeft;
    await userEvent.click(
      settingsCard('甲乙丙甲').getByRole('button', { name: '乙', exact: true }),
    );
    await expect.poll(() => deck.scrollLeft, { interval: 5 }).toBeGreaterThan(before);
    // 打断时卡确实还在半路（机器慢到已经滚完，这条就测不到东西）
    expect(rightGapOf('甲乙丙甲乙')).not.toBe(CARD_GAP);
    // 半路上来一下别的滚动（像浏览器为露出聚焦的输入框挪的那一下）：平滑滚动就停在这里
    deck.scrollTo({ left: deck.scrollLeft + 1, behavior: 'instant' });
    await settledAtLastCard('甲乙丙甲乙');
  });

  test('开新卡滚到一半你自己用滚轮往回滚了：照你的来，停下以后不拽回新卡（需求 0257）', async () => {
    await openLevels('乙', '丙', '甲');
    await settledAtLastCard('甲乙丙甲');
    const deck = document.querySelector('[data-settings-column]')?.parentElement;
    if (deck === null || deck === undefined) {
      throw new Error('设置页里没有那一排卡');
    }
    const before = deck.scrollLeft;
    await userEvent.click(
      settingsCard('甲乙丙甲').getByRole('button', { name: '乙', exact: true }),
    );
    await expect.poll(() => deck.scrollLeft, { interval: 5 }).toBeGreaterThan(before);
    const settled = new Promise((resolve) => {
      deck.addEventListener('scrollend', resolve, { once: true });
    });
    // 按着 Shift 滚轮横着挪那一排（需求 0082）：往回滚
    settingsCard('甲乙丙甲')
      .element()
      .dispatchEvent(
        new WheelEvent('wheel', { deltaY: -300, shiftKey: true, bubbles: true, cancelable: true }),
      );
    await settled;
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(rightGapOf('甲乙丙甲乙')).toBeLessThan(CARD_GAP);
  });

  test('在卡的内容上竖着滚只归这张卡，那一排不跟着横着走（需求 0073）', async () => {
    await openLevels('乙', '丙', '甲', '乙');
    await settledAtLastCard('甲乙丙甲乙');
    const deck = document.querySelector('[data-settings-column]')?.parentElement;
    if (deck === null || deck === undefined) {
      throw new Error('设置页里没有那一排卡');
    }
    const scrolledTo = deck.scrollLeft;
    expect(scrolledTo).toBeGreaterThan(0);
    const inCard = settingsCard('甲乙丙甲')
      .getByRole('button', { name: '乙', exact: true })
      .element();
    inCard.dispatchEvent(
      new WheelEvent('wheel', { deltaY: -120, bubbles: true, cancelable: true }),
    );
    expect(deck.scrollLeft).toBe(scrolledTo);
    // 按着 Shift 才横着挪那一排（需求 0082）
    inCard.dispatchEvent(
      new WheelEvent('wheel', { deltaY: -120, shiftKey: true, bubbles: true, cancelable: true }),
    );
    expect(deck.scrollLeft).toBe(scrolledTo - 120);
  });

  test('Esc 从最右边一张张收，收到起始的样子再按就离开设置；画布存的布局没变', async () => {
    const { runtime } = await openLevels('乙', '丙');
    const layout = activeCanvasOf(runtime).getState();
    await userEvent.keyboard('{Escape}');
    await expect.poll(settingsCardTitles).toEqual(['层级', '甲', '甲乙']);
    await userEvent.keyboard('{Escape}');
    await expect.poll(settingsCardTitles).toEqual(['层级', '甲']);
    await userEvent.keyboard('{Escape}');
    await expect.element(canvasRegion).toBeVisible();
    expect(activeCanvasOf(runtime).getState()).toBe(layout);
  });

  test('点了没有组件能接的东西：底部提示，卡不变', async () => {
    await openLevels();
    await userEvent.click(settingsCard('甲').getByRole('button', { name: NOWHERE_ITEM }));
    await expect.element(page.getByText('没有能显示它的卡片')).toBeVisible();
    expect(settingsCardTitles()).toEqual(['层级', '甲']);
  });

  test('状态栏的缩略图画的是设置里的卡，点右边就滚过去；写着一共几张', async () => {
    await openLevels('乙', '丙', '甲');
    const status = page.getByRole('contentinfo', { name: '状态栏' });
    await expect.element(status.getByText('6 张卡')).toBeVisible();
    const minimap = status.getByRole('scrollbar');
    await settledAtLastCard('甲乙丙甲');
    expect(minimap.element().querySelectorAll('i')).toHaveLength(5);
    await userEvent.click(minimap, { position: { x: 2, y: 9 } });
    const region = settingsRegion.element().getBoundingClientRect();
    await expect
      .poll(() => Math.round(settingsCard('层级').element().getBoundingClientRect().left))
      .toBe(Math.round(region.left) + CARD_GAP + NAV_WIDTH + CARD_GAP);
  });
});

describe('设置里的按键', () => {
  test('画布的键截下、不做事：⌘D、⌘W、⌘T、⌘]', async () => {
    const { runtime } = await openLevels();
    const layout = activeCanvasOf(runtime).getState();
    const keys: readonly (readonly [string, string])[] = [
      ['d', 'KeyD'],
      ['w', 'KeyW'],
      ['t', 'KeyT'],
      [']', 'BracketRight'],
    ];
    expect(keys.map(([key, code]) => isIntercepted(key, code))).toEqual([true, true, true, true]);
    expect(activeCanvasOf(runtime).getState()).toBe(layout);
    await expect.element(settingsRegion).toBeVisible();
  });

  test('插件登记的全局快捷键也截下、不做事（需求 0089）', async () => {
    const { runtime } = await openLevels();
    const presses: string[] = [];
    runtime.shortcuts.register({
      id: 'openatelier.files/quick-open',
      title: '快速打开文件',
      keys: ['Meta+P'],
      run: () => {
        presses.push('quick-open');
      },
    });
    expect(isIntercepted('p', 'KeyP')).toBe(true);
    expect(presses).toEqual([]);
  });

  test('焦点所在的卡声明了同一个键就归它', async () => {
    await openSettings();
    const field = settingsCard(FORM_TITLE).getByRole('textbox', { name: FORM_FIELD });
    await userEvent.fill(field, '要清掉的');
    await userEvent.keyboard('{Meta>}w{/Meta}');
    await expect.element(field).toHaveValue('');
  });

  test('↑↓ 在一张卡里走、走到哪开哪，→ 到右边那张，← 回左边；在文字框里是挪光标', async () => {
    await openLevels();
    settingsCard('层级').getByRole('button', { name: '甲' }).element().focus();
    await userEvent.keyboard('{ArrowDown}');
    await expect.poll(settingsCardTitles).toEqual(['层级', '乙']);
    const listItem = settingsCard('层级').getByRole('button', { name: '乙' });
    await expect.element(listItem).toHaveFocus();
    await userEvent.keyboard('{ArrowRight}');
    await expect.element(settingsCard('乙').getByRole('button', { name: '甲' })).toHaveFocus();
    await userEvent.keyboard('{ArrowLeft}');
    await expect.element(listItem).toHaveFocus();
    await userEvent.keyboard('{ArrowLeft}');
    await expect.element(settingsTabButton('层级')).toHaveFocus();
    await userEvent.keyboard('{ArrowUp}');
    await expect.poll(settingsCardTitles).toEqual([FORM_TITLE]);
    await expect.element(settingsTabButton('通用')).toHaveFocus();

    await userEvent.keyboard('{ArrowRight}');
    const field = settingsCard(FORM_TITLE).getByRole('textbox', { name: FORM_FIELD });
    await expect.element(field).toHaveFocus();
    await userEvent.keyboard('{ArrowLeft}');
    await expect.element(field).toHaveFocus();
  });

  test('用方向键走到没露全的卡：整排跟着滚过去', async () => {
    await openLevels('乙', '丙', '甲');
    await settledAtLastCard('甲乙丙甲');
    settingsCard('甲乙丙甲').getByRole('button', { name: '甲' }).element().focus();
    await userEvent.keyboard('{ArrowLeft}{ArrowLeft}{ArrowLeft}');
    const region = settingsRegion.element().getBoundingClientRect();
    const firstCardLeft = region.left + CARD_GAP + NAV_WIDTH + CARD_GAP;
    await expect
      .poll(() => Math.round(settingsCard('甲').element().getBoundingClientRect().left))
      .toBeGreaterThanOrEqual(Math.round(firstCardLeft));
    expect(settingsCard('甲').element().contains(document.activeElement)).toBe(true);
  });

  test('收掉有焦点的卡，焦点回到左边那张的当前项', async () => {
    await openLevels('乙');
    settingsCard('甲乙').getByRole('button', { name: '丙' }).element().focus();
    await userEvent.keyboard('{Escape}');
    await expect.poll(settingsCardTitles).toEqual(['层级', '甲']);
    await expect
      .poll(() => settingsCard('甲').element().contains(document.activeElement))
      .toBe(true);
  });

  test('外壳的菜单开着时 Esc 先关菜单', async () => {
    await openSettings();
    // 设置开着时浮岛上没有能右键的（需求 0196），用搜索框的编辑菜单
    await userEvent.click(searchBox, { button: 'right' });
    await expect.element(page.getByRole('menu')).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await expect.element(page.getByRole('menu')).not.toBeInTheDocument();
    await expect.element(settingsRegion).toBeVisible();
  });
});

describe('搜索设置', () => {
  test('⌘F 到搜索框；按名字、键、位置都搜得到，写着在哪；没命中的页签变淡', async () => {
    await openSettings();
    await userEvent.keyboard('{Meta>}f{/Meta}');
    await expect.element(searchBox).toHaveFocus();
    for (const query of ['关页签', '⌘w', '外壳 层级']) {
      await userEvent.fill(searchBox, query);
      const result = settingsCard('搜索结果').getByRole('button');
      await expect.element(result).toBeVisible();
      expect(result.elements()).toHaveLength(1);
      // 搜索结果是一张表（需求 0081）：名字是按钮，在哪、键在同一行的别的格里
      const row = result.element().closest('tr');
      expect(row?.textContent).toContain('层级 › 外壳');
      expect(row?.textContent).toContain('⌘W');
    }
    await expect.element(settingsTabButton('通用')).toHaveAttribute('data-dimmed', 'true');
    await expect.element(settingsTabButton('层级')).toHaveAttribute('data-dimmed', 'false');
  });

  test('没写搜索内容的页签按页签名搜得到', async () => {
    const { installPluginTab } = await openSettings();
    await installPluginTab(layoutTab);
    await userEvent.fill(searchBox, '看板');
    await userEvent.click(settingsCard('搜索结果').getByRole('button'));
    await expect.element(settingsTabButton('需求看板')).toHaveAttribute('aria-current', 'true');
    await expect.element(searchBox).toHaveValue('');
  });

  test('↓ 挑下一项、↩ 跳过去：开到那一张，搜索清空', async () => {
    await openSettings();
    await userEvent.fill(searchBox, '层级');
    const results = settingsCard('搜索结果').getByRole('button');
    await expect.poll(() => results.elements()).toHaveLength(2);
    await userEvent.keyboard('{ArrowDown}');
    await expect
      .poll(() => results.elements()[1]?.closest('tr')?.getAttribute('aria-current'))
      .toBe('true');
    await userEvent.keyboard('{Enter}');
    await expect.poll(settingsCardTitles).toEqual(['层级', '乙', '乙丙']);
    await expect.element(searchBox).toHaveValue('');
    // 焦点跟到那张卡里，方向键接着能用
    await expect
      .poll(() => settingsCard('乙丙').element().contains(document.activeElement))
      .toBe(true);
  });

  test('跳到起始的卡里的一行：那一行亮一下', async () => {
    await openLevels();
    await userEvent.fill(searchBox, FORM_ROW);
    await userEvent.keyboard('{Enter}');
    await expect.element(settingsTabButton('通用')).toHaveAttribute('aria-current', 'true');
    const row = settingsCard(FORM_TITLE).getByText(FORM_ROW);
    await expect
      .poll(() => row.element().closest('[data-settings-row]')?.getAnimations().length)
      .toBe(1);
  });

  test('没有结果写「没有找到」；Esc 先清搜索，不离开设置', async () => {
    await openSettings();
    await userEvent.fill(searchBox, '不存在的东西');
    await expect.element(page.getByText('没有找到「不存在的东西」')).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await expect.element(searchBox).toHaveValue('');
    expect(settingsCardTitles()).toEqual([FORM_TITLE]);
    await expect.element(settingsRegion).toBeVisible();
  });
});
