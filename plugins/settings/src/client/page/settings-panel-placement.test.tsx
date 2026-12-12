// 设置面板摆在哪（需求 0219）：让开浮岛（停在哪条边、收成圆点）和红绿灯那一条，四个角都点得到；缩回齿轮的途中画布还盖着。
// 0269 从壳子的浮岛、窗口、工作台测试搬来：面板是设置自己画的
import '@openatelier/ui/theme.css';
import { coveredCornersOf, shellPrefKey, stubDesktopWindow } from '@openatelier/testkit/page';
import { afterEach, describe, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { renderWithSettings } from './settings-testing.tsx';

const PLACEMENT_KEY = shellPrefKey('island-placement');
const HIDE_OVERLAYS = '{Meta>}{Backslash}{/Meta}';
const settingsPanel = page.getByRole('dialog', { name: '设置' });
const settingsRegion = page.getByRole('region', { name: '设置' });
const dot = page.getByRole('button', { name: /浮层藏起来了/ });
// 浮岛停在每条边的两头：0 是起点那一头，1 是另一头
const SETTINGS_CORNER_PLACEMENTS = (['top', 'right', 'bottom', 'left'] as const).flatMap((edge) => [
  { edge, ratio: 0 },
  { edge, ratio: 1 },
]);
const EDGE_NAMES = { top: '上', right: '右', bottom: '下', left: '左' } as const;
// 窗口小于 760 × 560 时面板离边只留 12，浮岛停的那条边要另外让开浮岛
const SMALL_WINDOW = { width: 720, height: 540 } as const;
const SETTINGS_WINDOWS = [
  { name: '默认窗口', size: null },
  { name: '小窗口 720 × 540', size: SMALL_WINDOW },
] as const;
// 面板跟浮岛（圆点）之间至少隔 8
const ISLAND_PANEL_GAP = 8;
// 设置页状态栏左右的内边距
const STATUS_PADDING_PX = 6;
const TWICE = 2;

afterEach(() => {
  // 浮岛的位置记在这台电脑上（localStorage），不带进下一条用例
  localStorage.removeItem(PLACEMENT_KEY);
});

function boxOf(element: Element): DOMRect {
  return element.getBoundingClientRect();
}

function elementOf(selector: string, what: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(selector);
  if (element === null) {
    throw new Error(`找不到${what}`);
  }
  return element;
}

/** 换窗口大小；`null` 是不换。 */
async function resizeWindowTo(
  size: { readonly width: number; readonly height: number } | null,
): Promise<void> {
  if (size !== null) {
    await page.viewport(size.width, size.height);
  }
}

/** 等设置面板长完：长的时候在缩放，量出来的四个角是半路上的，会躲开浮岛。 */
async function panelSettled(): Promise<void> {
  await expect.element(settingsPanel).toBeVisible();
  const animations = settingsPanel.element().getAnimations();
  await Promise.all(animations.map((animation) => animation.finished));
}

/** 按一个带 ⌘ 的键，返回它有没有被截下。 */
function isIntercepted(key: string, code: string): boolean {
  const event = new KeyboardEvent('keydown', {
    key,
    code,
    metaKey: true,
    bubbles: true,
    cancelable: true,
  });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

describe('设置面板让开浮岛（需求 0219）', () => {
  // 浮岛贴着四条边、停在两头各摆一次，大窗口和 720 × 540 的小窗口各一组：设置面板四个角往里缩一点都点得到，
  // 不落在浮岛上（面板在浮岛停的那条边让开到浮岛里侧再隔 8）
  for (const windowSize of SETTINGS_WINDOWS) {
    for (const placement of SETTINGS_CORNER_PLACEMENTS) {
      test(`开着设置时设置面板不被浮岛压着：${windowSize.name}，浮岛贴${EDGE_NAMES[placement.edge]}边、停在 ${String(placement.ratio)}，四个角都点得到`, async () => {
        localStorage.setItem(PLACEMENT_KEY, JSON.stringify(placement));
        const { settings } = await renderWithSettings();
        await resizeWindowTo(windowSize.size);
        settings.page.toggle();
        await panelSettled();
        expect(coveredCornersOf(settingsPanel.element())).toEqual([]);
      });
    }
  }

  test('小窗口里浮岛收成圆点再打开设置：面板让开圆点，四个角都点得到', async () => {
    const { settings } = await renderWithSettings();
    await resizeWindowTo(SMALL_WINDOW);
    await userEvent.keyboard(HIDE_OVERLAYS);
    await expect.element(dot).toBeVisible();
    settings.page.toggle();
    await panelSettled();
    expect(coveredCornersOf(settingsPanel.element())).toEqual([]);
    expect(boxOf(settingsPanel.element()).bottom).toBeLessThanOrEqual(
      boxOf(elementOf('[data-island-dot]', '圆点')).top - ISLAND_PANEL_GAP,
    );
  });

  test('浮岛贴在左边时，开着的设置面板在浮岛右边', async () => {
    localStorage.setItem(PLACEMENT_KEY, JSON.stringify({ edge: 'left', ratio: 0.5 }));
    const { settings } = await renderWithSettings();
    settings.page.toggle();
    await expect.element(settingsRegion).toBeVisible();
    await expect
      .poll(() => boxOf(settingsRegion.element()).left)
      .toBeGreaterThanOrEqual(boxOf(elementOf('[data-island-edge]', '浮岛')).right);
  });
});

describe('设置面板让开红绿灯那一条（需求 0197、0219）', () => {
  // 小窗口里面板离边只留 12，顶上要另外让开红绿灯那一条
  for (const windowSize of SETTINGS_WINDOWS) {
    test(`开着设置时设置面板顶上让开红绿灯那一条（${windowSize.name}）：四个角都点得到，不被红绿灯那块和浮岛盖住`, async () => {
      // 浮岛在默认的右下角：顶上只有红绿灯那一条要让
      stubDesktopWindow();
      const { settings } = await renderWithSettings();
      await resizeWindowTo(windowSize.size);
      settings.page.toggle();
      await panelSettled();
      const band = settings.facades.window.controlsBand();
      expect(band).toBeGreaterThan(0);
      expect(boxOf(settingsPanel.element()).top).toBeGreaterThanOrEqual(band);
      expect(coveredCornersOf(settingsPanel.element())).toEqual([]);
    });
  }
});

describe('面板里的状态栏、缩回途中', () => {
  test('开着设置时底下的状态栏排成一行靠右：缩略图和卡数不散在左下角', async () => {
    const { settings } = await renderWithSettings();
    settings.page.toggle();
    const statusBar = page.getByRole('contentinfo', { name: '状态栏' });
    await expect.element(statusBar).toBeVisible();
    const footer = statusBar.element();
    const style = getComputedStyle(footer);
    expect(style.display).toBe('flex');
    expect(style.whiteSpace).toBe('nowrap');
    // 卡数是最后一样，贴着状态栏右边（只隔内边距）
    const cardCount = statusBar.getByText(/张卡$/u).element().getBoundingClientRect();
    expect(cardCount.right).toBeGreaterThan(boxOf(footer).right - STATUS_PADDING_PX * TWICE);
  });

  test('设置缩回齿轮的动画途中面板层还挂着、画布还盖着：⌘= 截下（需求 0283 合前审核 P1）', async () => {
    const { settings } = await renderWithSettings({ motion: 'full' });
    settings.page.toggle();
    await expect.element(settingsRegion).toBeVisible();
    settings.page.toggle();
    expect(settings.page.getState().isOpen).toBe(false);
    expect(isIntercepted('=', 'Equal')).toBe(true);
    // 还在缩回：设置面板还挂着
    expect(settingsRegion.elements()).toHaveLength(1);
  });
});
