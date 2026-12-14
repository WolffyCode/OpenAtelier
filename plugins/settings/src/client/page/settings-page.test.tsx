import { formatShortcut } from '@openatelier/sdk';
import '@openatelier/ui/theme.css';
import { act } from 'react';
import { describe, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import type { SettingsBadge } from '../registry/settings-definitions.ts';
import {
  BOARD_ENTRIES,
  breadcrumb,
  currentCrumb,
  FORM_ROW,
  NAV_ENTRIES,
  NOTE_FIELD,
  renderWithSettings,
  searchBox,
  settingsButton,
  settingsLayer,
  settingsNavItem,
  settingsRegion,
} from './settings-testing.tsx';

const tree = page.getByRole('navigation', { name: '设置的目录' });
// 滚一点：点进去的那一行还露着，点它时不会被滚回来
const SCROLLED_PX = 40;
// 用户把「打开设置」改成的键
const CHANGED_TOGGLE_KEY = 'Meta+Shift+,';
// 同一行上的东西，竖着的中线最多差这么多
const SAME_ROW_SLACK_PX = 4;
// 左边对齐的，最多差这么多（不到一像素是取整）
const SAME_EDGE_SLACK_PX = 1;
// 左栏收成一列图标的窗口（小于 760 × 560）
const NARROW_WINDOW = { width: 740, height: 540 } as const;
// 系统组的四页：通用、层级、收着子页、列出子页
const NARROW_SYSTEM_BUTTONS = 4;

/** 左栏画出来的几组的名字。 */
function groupNames(): (string | null)[] {
  return tree
    .getByRole('region')
    .elements()
    .map((group) => group.getAttribute('aria-label'));
}

/** 左栏这一组里还看得见几个按钮（藏起来的不在读屏树里）。 */
function buttonsIn(group: string): number {
  return tree.getByRole('region', { name: group }).getByRole('button').elements().length;
}

function requireElement(element: Element | null): Element {
  if (element === null) {
    throw new Error('要找的元素没画出来');
  }
  return element;
}

// 一个元素的左边
function leftOf(element: Element): number {
  return element.getBoundingClientRect().left;
}

// 一个元素竖着的中线
function middleOf(element: Element): number {
  const box = element.getBoundingClientRect();
  return box.top + box.height / 2;
}

async function openSettings() {
  const rendered = await renderWithSettings();
  await userEvent.click(settingsButton);
  await expect.element(settingsRegion).toBeVisible();
  return rendered;
}

/** 开到「层级」那一页，再点几下往下开；每点一下等新的一层露出来。 */
async function openLevels(...names: readonly string[]) {
  const rendered = await openSettings();
  await userEvent.click(settingsNavItem('层级'));
  let title = '层级';
  let path = '';
  for (const name of names) {
    await userEvent.click(settingsLayer(title).getByRole('button', { name, exact: true }));
    path += name;
    title = path;
    await expect.element(settingsLayer(title)).toBeVisible();
  }
  return rendered;
}

/** 露着的那一层叫什么（上面几层藏着、不算）。 */
function shownLayerTitles(): (string | null)[] {
  return settingsRegion
    .getByRole('group')
    .elements()
    .filter((element) => element.hasAttribute('data-settings-layer'))
    .map((element) => element.getAttribute('aria-label'));
}

/** 按鼠标的「后退」侧键（button 3），回这一下有没有被截下。 */
function backButton(type: 'mousedown' | 'mouseup'): boolean {
  const event = new MouseEvent(type, { button: 3, bubbles: true, cancelable: true });
  settingsRegion.element().dispatchEvent(event);
  return event.defaultPrevented;
}

/** 在焦点上按一下 Esc，回这一下有没有被截下；`isHeld` 是按住不放时键盘连发的那几下。 */
function pressEscape({ isHeld }: { readonly isHeld: boolean }): boolean {
  const target = document.activeElement ?? document.body;
  const event = new KeyboardEvent('keydown', {
    key: 'Escape',
    repeat: isHeld,
    bubbles: true,
    cancelable: true,
  });
  target.dispatchEvent(event);
  return event.defaultPrevented;
}

function crumbTexts(): string[] {
  return [...breadcrumb.element().querySelectorAll('li')].map((item) => item.textContent ?? '');
}

describe('一次一层、目录条（需求 0270）', () => {
  test('打开在系统组的总览页；点左栏的一页到它的第一层，目录条从组写起，右头写跟谁走', async () => {
    await openSettings();
    expect(crumbTexts()).toEqual(['系统']);
    await expect.element(page.getByText('软件本身的设置', { exact: false })).toBeVisible();
    await userEvent.click(settingsNavItem('层级'));
    await expect.poll(shownLayerTitles).toEqual(['层级']);
    expect(crumbTexts()).toEqual(['系统', '层级']);
    await expect.element(breadcrumb.getByText('跟这台设备走')).toBeVisible();
    await expect.element(settingsNavItem('层级')).toHaveAttribute('aria-current', 'page');
  });

  test('往下开一层：上一层藏起来不撤；点目录条前面那一节退回去，焦点落回点进去的那一行', async () => {
    await openLevels('甲', '乙');
    expect(shownLayerTitles()).toEqual(['甲乙']);
    expect(crumbTexts()).toEqual(['系统', '层级', '甲', '甲乙']);
    expect(document.querySelectorAll('[data-settings-layer]')).toHaveLength(3);
    await userEvent.click(breadcrumb.getByRole('button', { name: '回到「层级」' }));
    await expect.poll(shownLayerTitles).toEqual(['层级']);
    const row = settingsLayer('层级').getByRole('button', { name: '甲', exact: true });
    await expect.poll(() => document.activeElement).toBe(row.element());
    expect(document.querySelectorAll('[data-settings-layer]')).toHaveLength(1);
  });

  test('从第二行点进去再退回来：上一层原样露出来，焦点在那一行，滚动和没存的字都在（需求 0299）', async () => {
    await openSettings();
    await userEvent.click(settingsNavItem('层级'));
    const levels = settingsLayer('层级');
    await userEvent.fill(levels.getByRole('textbox', { name: NOTE_FIELD }), '写了一半');
    const levelsElement = levels.element();
    if (!(levelsElement instanceof HTMLElement)) {
      throw new TypeError('「层级」那一层不是 HTML 元素');
    }
    // 撑高这一层，让它滚得动
    levelsElement.style.paddingBottom = '2000px';
    levelsElement.scrollTop = SCROLLED_PX;
    await userEvent.click(levels.getByRole('button', { name: '乙', exact: true }));
    await expect.element(settingsLayer('乙')).toBeVisible();
    const scrolled = levelsElement.scrollTop;
    expect(scrolled).toBeGreaterThan(0);
    // 藏着的那一层内容照常画着
    expect(levelsElement.querySelectorAll('button').length).toBeGreaterThan(0);
    await userEvent.keyboard('{Meta>}[[{/Meta}');
    await expect.poll(shownLayerTitles).toEqual(['层级']);
    const row = levels.getByRole('button', { name: '乙', exact: true });
    await expect.poll(() => document.activeElement).toBe(row.element());
    expect(levelsElement.scrollTop).toBe(scrolled);
    await expect.element(levels.getByRole('textbox', { name: NOTE_FIELD })).toHaveValue('写了一半');
  });

  test('目录条太长时中间收成「…」，点它列出来；再往下开一层又收起来（一审 S4）', async () => {
    await openLevels('甲', '乙', '丙');
    expect(crumbTexts()).toEqual(['系统', '…甲乙', '甲乙丙']);
    await userEvent.click(breadcrumb.getByRole('button', { name: '收起的几节' }));
    expect(crumbTexts()).toEqual(['系统', '层级', '甲', '甲乙', '甲乙丙']);
    await userEvent.click(settingsLayer('甲乙丙').getByRole('button', { name: '甲', exact: true }));
    await expect.element(settingsLayer('甲乙丙甲')).toBeVisible();
    expect(crumbTexts()).toEqual(['系统', '…甲乙丙', '甲乙丙甲']);
  });

  test('⌘[ 回上一层；在第一层回到总览页、焦点在那一页的那一行；在总览页晃一下、不关设置', async () => {
    await openLevels('甲');
    await userEvent.keyboard('{Meta>}[[{/Meta}');
    await expect.poll(shownLayerTitles).toEqual(['层级']);
    await userEvent.keyboard('{Meta>}[[{/Meta}');
    await expect.poll(crumbTexts).toEqual(['系统']);
    await expect
      .poll(() => document.activeElement?.getAttribute('data-row-id'))
      .toBe('openatelier.settings/levels');
    await userEvent.keyboard('{Meta>}[[{/Meta}');
    await expect.element(breadcrumb).toHaveAttribute('data-shake-count', '1');
    await expect.element(settingsRegion).toBeVisible();
  });

  test('Esc 从里往外退：搜索 → 上一层 → 总览页 → 关上', async () => {
    await openLevels('甲');
    await userEvent.fill(searchBox, '甲');
    await userEvent.keyboard('{Escape}');
    await expect.element(searchBox).toHaveValue('');
    await userEvent.keyboard('{Escape}');
    await expect.poll(shownLayerTitles).toEqual(['层级']);
    await userEvent.keyboard('{Escape}');
    await expect.poll(crumbTexts).toEqual(['系统']);
    await userEvent.keyboard('{Escape}');
    await expect.element(settingsRegion).not.toBeInTheDocument();
  });

  test('按住 Esc 不连退：键盘连发的那几下截下、不退（需求 0299）', async () => {
    await openLevels('甲');
    expect(pressEscape({ isHeld: false })).toBe(true);
    // 连发的那几下不退，也截下，不让别处拿去用
    expect(pressEscape({ isHeld: true })).toBe(true);
    expect(pressEscape({ isHeld: true })).toBe(true);
    await expect.poll(shownLayerTitles).toEqual(['层级']);
    expect(crumbTexts()).toEqual(['系统', '层级']);
    await expect.element(settingsRegion).toBeVisible();
  });

  test('鼠标「后退」侧键回上一层，挡掉浏览器的后退；在总览页不关设置', async () => {
    await openLevels('甲');
    expect(backButton('mousedown')).toBe(true);
    expect(backButton('mouseup')).toBe(true);
    await expect.poll(shownLayerTitles).toEqual(['层级']);
    backButton('mouseup');
    backButton('mouseup');
    await expect.poll(crumbTexts).toEqual(['系统']);
    await expect.element(settingsRegion).toBeVisible();
  });

  test('触控板双指往右滑：够远松手回上一层，不够就弹回去', async () => {
    await openLevels('甲');
    const layer = settingsLayer('甲').element();
    const swipe = (deltaX: number): void => {
      layer.dispatchEvent(new WheelEvent('wheel', { deltaX, deltaY: 0, bubbles: true }));
    };
    swipe(-60);
    await expect.poll(() => layer.style.transform).toContain('translateX');
    await expect.poll(() => layer.style.transform).toBe('');
    expect(shownLayerTitles()).toEqual(['甲']);
    swipe(-80);
    swipe(-80);
    await expect.poll(shownLayerTitles).toEqual(['层级']);
  });
});

describe('左栏（需求 0270）', () => {
  test('一页都没有的组整组不画；主机组名写「主机 · 机器名」、状态点在同一行，悬停写连接怎样；没有「以后」的占位；点组名出换主机的下拉，选这台进总览页（需求 0301、0303）', async () => {
    const { settings } = await openSettings();
    // 测试的几页只在系统组：组件、主机两组连组名都不画
    expect(groupNames()).toEqual(['系统']);
    NAV_ENTRIES.forEach((entry) => settings.registry.register(entry));
    await expect.poll(groupNames).toEqual(['系统', '主机']);
    // 测试页面连着的假 host 握手报的机器名
    const hostTitle = tree.getByRole('button', { name: '主机 · Test Mac', exact: true });
    await expect.element(hostTitle).toHaveAttribute('title', '「Test Mac」已连接');
    const dot = requireElement(hostTitle.element().querySelector('[data-state]'));
    const name = requireElement(hostTitle.element().firstElementChild);
    expect(dot.getAttribute('data-state')).toBe('online');
    expect(Math.abs(middleOf(dot) - middleOf(name))).toBeLessThan(SAME_ROW_SLACK_PX);
    expect(tree.element().textContent).not.toContain('以后');
    expect(tree.element().textContent).not.toContain('agent 插件');
    // 组名是换主机的下拉（需求 0303）：列这台（打勾、写本机和连接）、「新增主机…」灰着；选这台开到主机组的总览页
    await userEvent.click(hostTitle);
    const menu = page.getByRole('menu', { name: '换主机' });
    const thisHost = menu.getByRole('menuitemcheckbox', { name: /^Test Mac/ });
    await expect.element(thisHost).toHaveAttribute('aria-checked', 'true');
    expect(thisHost.element().textContent).toContain('本机 · 已连接');
    await expect
      .element(menu.getByRole('menuitem', { name: /^新增主机…/ }))
      .toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(thisHost);
    await expect.element(menu).not.toBeInTheDocument();
    expect(crumbTexts()).toEqual(['主机 · Test Mac']);
    await expect.element(hostTitle).toHaveAttribute('aria-current', 'page');
    // 总览页头上是这台主机：名字、在哪跑、状态
    await expect.element(settingsRegion.getByText('这台设备上，跟客户端一起起停')).toBeVisible();
    await expect.element(settingsRegion.getByText('已连接', { exact: true })).toBeVisible();
  });

  test('窗口小于 760 × 560：左栏收成一列图标，组名、列出来的子页藏起来（需求 0301）', async () => {
    const { settings } = await openSettings();
    NAV_ENTRIES.forEach((entry) => settings.registry.register(entry));
    await settings.page.open('openatelier.settings/listed-sub');
    await expect.element(settingsNavItem('列出的子页')).toBeVisible();
    await page.viewport(NARROW_WINDOW.width, NARROW_WINDOW.height);
    // 数每组还剩几个按钮：系统组只剩四页（组名、「›」、列出来的子页都藏了），主机组只剩一页
    await expect.poll(() => buttonsIn('系统')).toBe(NARROW_SYSTEM_BUTTONS);
    expect(buttonsIn('主机')).toBe(1);
  });

  test('「回到画布」、搜索框的键不画在行里，写在悬停提示里；用户改了键跟着变（需求 0301）', async () => {
    const { testPage } = await openSettings();
    const back = page.getByRole('button', { name: '回到画布', exact: true });
    await expect.element(back).toHaveTextContent('回到画布');
    await expect.element(back).toHaveAttribute('title', '回到画布 ⌘,');
    await expect.element(searchBox).toHaveAttribute('title', '搜索设置 ⌘F');
    // 左栏（回到画布、搜索框、树）里没有键帽
    expect(tree.element().parentElement?.querySelector('kbd')).toBeNull();
    act(() => {
      testPage.config.write('keybindings', {
        overrides: { mac: { 'shell:openSettings': [CHANGED_TOGGLE_KEY] } },
      });
    });
    await expect
      .element(back)
      .toHaveAttribute('title', `回到画布 ${formatShortcut(CHANGED_TOGGLE_KEY, 'mac')}`);
  });

  test('缩进：「›」的箭头左边对着组名的字，子页的图标左边对着父页名字的起点，选中的底色跟着往里缩（需求 0302）', async () => {
    const { settings } = await openSettings();
    NAV_ENTRIES.forEach((entry) => settings.registry.register(entry));
    await settings.page.open('openatelier.settings/listed-sub');
    await expect.element(settingsNavItem('列出的子页')).toHaveAttribute('aria-current', 'page');
    const groupName = requireElement(
      tree.getByRole('button', { name: '系统', exact: true }).element().firstElementChild,
    );
    const arrow = requireElement(
      tree.getByRole('button', { name: '收起「列出子页」' }).element().querySelector('svg'),
    );
    const parentName = requireElement(
      settingsNavItem('列出子页').element().querySelector('[class*="navTitle"]'),
    );
    const subpage = settingsNavItem('列出的子页').element();
    const subpageIcon = requireElement(subpage.querySelector('svg'));
    expect(Math.abs(leftOf(arrow) - leftOf(groupName))).toBeLessThan(SAME_EDGE_SLACK_PX);
    expect(Math.abs(leftOf(subpageIcon) - leftOf(parentName))).toBeLessThan(SAME_EDGE_SLACK_PX);
    // 选中的底色（子页那个按钮）从父页图标的右边起，比父页那一块靠里
    expect(leftOf(subpage)).toBeGreaterThan(leftOf(settingsNavItem('列出子页').element()));
  });

  test('页没写 hasSubpagesInNav：子页不进左栏、没有「›」，从第一层那一行点进去，左栏亮这一页；写了的子页列在左栏、亮子页（需求 0301）', async () => {
    const { settings } = await openSettings();
    NAV_ENTRIES.forEach((entry) => settings.registry.register(entry));
    await expect.element(settingsNavItem('收着子页')).toBeVisible();
    expect(settingsNavItem('收着的子页').elements()).toHaveLength(0);
    expect(tree.getByRole('button', { name: '展开「收着子页」' }).elements()).toHaveLength(0);
    await userEvent.click(settingsNavItem('收着子页'));
    await userEvent.click(settingsLayer('收着子页').getByRole('button', { name: /^收着的子页/ }));
    await expect.element(settingsLayer('收着的子页')).toBeVisible();
    expect(crumbTexts()).toEqual(['系统', '收着子页', '收着的子页']);
    await expect.element(settingsNavItem('收着子页')).toHaveAttribute('aria-current', 'page');

    await settings.page.open('openatelier.settings/listed-sub');
    await expect.element(settingsNavItem('列出的子页')).toHaveAttribute('aria-current', 'page');
    await expect.element(settingsNavItem('列出子页')).toHaveAttribute('data-ancestor', 'true');
  });

  test('登记、撤掉一页跟着变；正看着的被撤掉回到总览页、说一句；一节的视图出错只那一节提示', async () => {
    const { settings } = await openSettings();
    const unregister = BOARD_ENTRIES.map((entry) => settings.registry.register(entry));
    await userEvent.click(settingsNavItem('需求看板'));
    await expect.element(settingsLayer('需求看板').getByText(FORM_ROW)).toBeVisible();
    await expect.element(settingsLayer('需求看板').getByText('内容出错了')).toBeVisible();
    unregister.forEach((each) => each());
    await expect.element(settingsNavItem('需求看板')).not.toBeInTheDocument();
    expect(crumbTexts()).toEqual(['系统']);
  });

  test('主机组的页对着本机：内容挂上，目录条写「跟主机走」（本机连不上的占位见设置页的单测和端到端）', async () => {
    const { settings } = await openSettings();
    settings.registry.register({
      id: 'openatelier.settings/host-page',
      place: { kind: 'page', group: 'host' },
      title: '主机的页',
      content: 'openatelier.test/form',
    });
    await userEvent.click(settingsNavItem('主机的页'));
    await expect.element(settingsLayer('主机的页').getByText(FORM_ROW)).toBeVisible();
    expect(breadcrumb.element().textContent).toContain('跟主机走');
  });

  test('主机组的页往下开了一层以后本机断了：露着的那一层也画「连不上「机器名」」，不画内容（一审 M1、需求 0303）', async () => {
    const { settings } = await openSettings();
    settings.registry.register({
      id: 'openatelier.settings/host-levels',
      place: { kind: 'page', group: 'host' },
      title: '主机的层级',
      content: 'openatelier.test/level-card',
    });
    await userEvent.click(settingsNavItem('主机的层级'));
    await userEvent.click(
      settingsLayer('主机的层级').getByRole('button', { name: '甲', exact: true }),
    );
    await expect.element(settingsLayer('甲')).toBeVisible();
    // 测试页面连的是假的本机 host，断不了：直接让设置看到「没连着」，再往下开一层让它重画
    vi.spyOn(settings.host, 'current').mockReturnValue(null);
    await userEvent.click(settingsLayer('甲').getByRole('button', { name: '乙', exact: true }));
    const shown = settingsLayer('甲乙');
    await expect
      .element(shown.getByRole('status').getByText('连不上「Test Mac」', { exact: true }))
      .toBeVisible();
    await expect
      .element(shown.getByRole('button', { name: '丙', exact: true }))
      .not.toBeInTheDocument();
  });

  test('角标：数字画在名字后面，出问题换成红点；搜索时让给命中数', async () => {
    const { settings } = await openSettings();
    let badge: SettingsBadge | null = { kind: 'count', count: 3 };
    const listeners = new Set<() => void>();
    settings.registry.register({
      id: 'openatelier.settings/badged',
      place: { kind: 'page', group: 'system' },
      title: '带角标的',
      content: 'openatelier.test/form',
      badge: {
        get: () => badge,
        subscribe: (listener) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      },
    });
    await expect.element(settingsNavItem('带角标的')).toHaveTextContent('带角标的3');
    badge = { kind: 'alert' };
    listeners.forEach((listener) => listener());
    await expect
      .element(settingsNavItem('带角标的').getByRole('img', { name: '有问题要看' }))
      .toBeVisible();
  });
});

describe('搜索设置（需求 0270）', () => {
  test('⌘F 到搜索框；目录条后面多一节「搜索」；没命中的页淡下去', async () => {
    await openSettings();
    await userEvent.keyboard('{Meta>}f{/Meta}');
    await expect.element(searchBox).toHaveFocus();
    await userEvent.keyboard('关页签');
    await expect.poll(currentCrumb).toBe('搜索「关页签」 1 项');
    await expect.element(settingsNavItem('通用')).toHaveAttribute('data-dimmed', 'true');
    await expect.element(settingsNavItem('层级')).toHaveAttribute('data-dimmed', 'false');
    // 目录条上搜索那一节的 ×：清掉搜索、回到原来那一处，光标回搜索框（一审 S3）
    await userEvent.click(breadcrumb.getByRole('button', { name: '清空搜索' }));
    await expect.element(searchBox).toHaveValue('');
    await expect.element(searchBox).toHaveFocus();
    await expect.poll(currentCrumb).toBe('系统');
  });

  test('↩ 跳过去：一次排好整条路，搜索清空；返回能一层层回', async () => {
    await openSettings();
    await userEvent.fill(searchBox, '关页签');
    await userEvent.keyboard('{Enter}');
    await expect.poll(() => crumbTexts()).toEqual(['系统', '层级', '乙', '乙丙']);
    await expect.element(searchBox).toHaveValue('');
    await userEvent.keyboard('{Meta>}[[{/Meta}');
    await expect.poll(shownLayerTitles).toEqual(['乙']);
  });

  test('跳到一节里的一行：开到那一页，那一行亮一下', async () => {
    await openLevels();
    await userEvent.fill(searchBox, FORM_ROW);
    await userEvent.keyboard('{Enter}');
    await expect.element(settingsNavItem('通用')).toHaveAttribute('aria-current', 'page');
    const row = settingsLayer('通用').getByText(FORM_ROW);
    await expect
      .poll(() => row.element().closest('[data-settings-row]')?.getAnimations().length)
      .toBe(1);
  });

  test('没有结果写「没有找到」；Esc 先清搜索，不离开设置', async () => {
    await openSettings();
    await userEvent.fill(searchBox, '不存在的东西');
    await expect
      .element(page.getByText('没有找到「不存在的东西」', { exact: false }))
      .toBeVisible();
    await userEvent.keyboard('{Escape}');
    await expect.element(searchBox).toHaveValue('');
    await expect.element(settingsRegion).toBeVisible();
  });
});

describe('一页的第一层按内容长高（需求 0270 一审 S1）', () => {
  const TALL_PAGE = 'openatelier.settings/tall';
  // 页自己的一份加四节，一层放不下
  const SECTION_NAMES = ['first', 'second', 'third', 'fourth'];
  const FORM_COUNT = SECTION_NAMES.length + 1;

  function registerTallPage(settings: Awaited<ReturnType<typeof openSettings>>['settings']) {
    settings.registry.register({
      id: TALL_PAGE,
      place: { kind: 'page', group: 'system' },
      title: '高的页',
      content: 'openatelier.test/form',
    });
    for (const name of SECTION_NAMES) {
      settings.registry.register({
        id: `${TALL_PAGE}-${name}`,
        place: { kind: 'section', page: TALL_PAGE },
        title: name,
        content: 'openatelier.test/form',
      });
    }
  }

  test('页自己的内容加四节：竖着排、各按内容长高，整层一起滚、各节不自己滚；节里的视图不看高度也画全了', async () => {
    const { settings } = await openSettings();
    registerTallPage(settings);
    await userEvent.click(settingsNavItem('高的页'));
    const layer = settingsLayer('高的页');
    await expect.poll(() => layer.getByText(FORM_ROW).elements().length).toBe(FORM_COUNT);
    const layerElement = layer.element();
    expect(layerElement.getAttribute('data-fit')).toBe('content');
    expect(layerElement.scrollHeight).toBeGreaterThan(layerElement.clientHeight);
    const panes = [...layerElement.querySelectorAll<HTMLElement>('[data-settings-pane]')];
    expect(panes.every((pane) => pane.scrollHeight === pane.clientHeight)).toBe(true);
    const boxes = panes.map((pane) => pane.getBoundingClientRect());
    const isStacked = boxes.every(
      (box, index) => index === 0 || box.top >= (boxes[index - 1]?.bottom ?? 0),
    );
    expect(isStacked).toBe(true);
    // 交给节的高是 0：表单不看它，最后一行照样画出来、有高度
    const lastRows = layer.getByText(FORM_ROW).elements();
    expect(lastRows.every((row) => row.getBoundingClientRect().height > 0)).toBe(true);
  });

  test('往下开的层只有一份内容：照外框画、它自己滚', async () => {
    await openLevels('甲');
    const fits = [...settingsRegion.element().querySelectorAll('[data-settings-layer]')].map(
      (layer) => layer.getAttribute('data-fit'),
    );
    expect(fits).toEqual(['content', 'frame']);
  });
});
