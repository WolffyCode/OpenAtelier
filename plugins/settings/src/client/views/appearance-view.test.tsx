// 「外观」第一层的组件测试：真的主题登记表和外观服务接内存配置，把主题那一节画出来核对（需求 0104、0287）
import '@openatelier/ui/theme.css';
import { DARK_THEME_ID, LIGHT_THEME_ID, SYSTEM_THEME, type ThemeKind } from '@openatelier/sdk';
import {
  createMemoryConfig,
  createTestAppearance,
  createTestModel,
  createTestTheme,
} from '@openatelier/testkit';
import { act } from 'react';
import { describe, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { appearanceModelOf } from '../models/appearance.ts';
import { AppearanceView } from './appearance-view.tsx';
import { mountView, viewProps } from './view-testing.tsx';

const BOX = { width: 1100, height: 900, cols: 0, rows: 0 };
const PAPER_ID = 'alice.themes/paper';
const NIGHT_ID = 'alice.themes/night';

async function showTab(systemKind: ThemeKind = 'dark') {
  const config = createMemoryConfig();
  const services = createTestAppearance({ config, systemKind });
  const model = await createTestModel(appearanceModelOf(services.api), {}, { config });
  mountView(<AppearanceView {...viewProps(model, BOX)} />, { height: BOX.height });
  return { config, model, ...services };
}

const tile = (name: string) => page.getByRole('radio', { name: new RegExp(`^${name}`) });

/** 一格缩略图里某一块的底色。 */
function thumbPartColor(name: string, part: string): string {
  const element = tile(name).element().querySelector(`[class*="${part}"]`);
  return element === null ? '' : getComputedStyle(element).backgroundColor;
}

/** 一个颜色值在这个浏览器里算出来是什么（rgb 写法），跟取到的样式比。 */
function computedColor(color: string): string {
  const probe = document.body.appendChild(document.createElement('i'));
  probe.style.color = color;
  const value = getComputedStyle(probe).color;
  probe.remove();
  return value;
}

describe('「外观」页签（需求 0104）', () => {
  test('三格缩略图：浅色、深色、跟随系统，各用那套主题自己的颜色画', async () => {
    const { themes } = await showTab();
    await expect
      .element(page.getByText(/^界面现在只打磨深色，浅色和跟随系统暂时停用；以后装了带主题的插件/))
      .toBeVisible();
    await expect.element(page.getByRole('heading', { level: 3, name: '主题' })).toBeVisible();
    const radios = page.getByRole('radiogroup', { name: '主题' }).getByRole('radio');
    expect(
      radios.elements().map((each) => each.querySelector('[class*="tileName"]')?.textContent),
    ).toEqual(['浅色', '深色正在用', '跟随系统']);
    for (const [name, id] of [
      ['浅色', LIGHT_THEME_ID],
      ['深色', DARK_THEME_ID],
    ] as const) {
      const colors = themes.get(id)?.colors;
      expect(thumbPartColor(name, 'thumb_')).toBe(computedColor(colors?.chrome ?? ''));
      expect(thumbPartColor(name, 'thumbCard')).toBe(computedColor(colors?.island ?? ''));
      // 新外壳（需求 0287）：卡浮在整块画布上，左边一整条侧边栏
      expect(thumbPartColor(name, 'thumbCanvas')).toBe(computedColor(colors?.canvas ?? ''));
    }
    expect(tile('跟随系统').element().querySelectorAll('[class*="thumb_"]')).toHaveLength(2);
  });

  test('每格下面的小字；跟随系统写系统现在是什么，系统换了跟着变', async () => {
    const { setSystemKind } = await showTab('dark');
    await expect.element(tile('浅色').getByText('白底、浅灰外框、淡蓝选中')).toBeVisible();
    await expect.element(tile('深色').getByText('现在这套')).toBeVisible();
    await expect.element(tile('跟随系统').getByText('系统现在是深色 → 深色')).toBeVisible();
    act(() => setSystemKind('light'));
    await expect.element(tile('跟随系统').getByText('系统现在是浅色 → 浅色')).toBeVisible();
  });

  test('浅色、跟随系统暂时停用（需求 0157）：点不动、不存，各写一句「暂时停用」', async () => {
    const { config } = await showTab();
    for (const name of ['浅色', '跟随系统']) {
      await expect.element(tile(name)).toBeDisabled();
      await expect.element(tile(name).getByText('暂时停用')).toBeVisible();
      await userEvent.click(tile(name), { force: true });
    }
    await expect.element(tile('深色')).toBeEnabled();
    await expect.element(tile('深色').getByText('暂时停用')).not.toBeInTheDocument();
    await expect.element(tile('深色')).toHaveAttribute('aria-checked', 'true');
    expect(config.updates).toHaveLength(0);
  });

  test('以前存的浅色、跟随系统照样生效；Tab 停在深色上，点深色换回来', async () => {
    const { config } = await showTab();
    for (const [name, theme] of [
      ['浅色', LIGHT_THEME_ID],
      ['跟随系统', SYSTEM_THEME],
    ] as const) {
      act(() => config.write('appearance', { theme }));
      await expect.element(tile(name)).toHaveAttribute('aria-checked', 'true');
      await expect.element(tile(name).getByText('正在用')).toBeVisible();
      expect(tile(name).element().tabIndex).toBe(-1);
      expect(tile('深色').element().tabIndex).toBe(0);
    }
    await expect
      .element(page.getByText(/系统浅色时用浅色，深色时用深色；现在用的是「深色」/))
      .toBeVisible();
    await userEvent.click(tile('深色'));
    await expect.element(tile('深色')).toHaveAttribute('aria-checked', 'true');
    expect(config.updates.flatMap(({ changes }) => changes)).toEqual([
      { op: 'remove', path: ['theme'] },
    ]);
  });

  test('插件的主题点一下就存：描框打勾、标正在用；选回深色从配置里去掉', async () => {
    const { config, themes } = await showTab();
    act(() => {
      themes.register(createTestTheme(NIGHT_ID, 'dark', '夜'));
    });
    await expect.element(tile('深色')).toHaveAttribute('aria-checked', 'true');
    await userEvent.click(tile('夜'));
    await expect.element(tile('夜')).toHaveAttribute('aria-checked', 'true');
    await expect.element(tile('夜').getByText('正在用')).toBeVisible();
    await expect.element(tile('深色').getByText('正在用')).not.toBeInTheDocument();
    await userEvent.click(tile('深色'));
    await expect.element(page.getByRole('button', { name: '恢复默认' })).not.toBeInTheDocument();
    await userEvent.click(tile('夜'));
    await userEvent.click(page.getByRole('button', { name: '恢复默认' }));
    await expect.element(tile('深色')).toHaveAttribute('aria-checked', 'true');
    expect(config.updates.flatMap(({ changes }) => changes)).toEqual([
      { op: 'set', path: ['theme'], value: NIGHT_ID },
      { op: 'remove', path: ['theme'] },
      { op: 'set', path: ['theme'], value: NIGHT_ID },
      { op: 'remove', path: ['theme'] },
    ]);
  });

  test('方向键在能选的几格之间换并选上，跳过停用的；Tab 只停在选中的那一格', async () => {
    const { model, themes } = await showTab();
    act(() => {
      themes.register(createTestTheme(NIGHT_ID, 'dark', '夜'));
    });
    await expect.element(tile('夜')).toBeVisible();
    expect(tile('深色').element().tabIndex).toBe(0);
    expect(tile('夜').element().tabIndex).toBe(-1);
    tile('深色').element().focus();
    await userEvent.keyboard('{ArrowRight}');
    await expect.element(tile('夜')).toHaveFocus();
    await expect.element(tile('夜')).toHaveAttribute('aria-checked', 'true');
    expect(model.getState().values.theme).toBe(NIGHT_ID);
    await userEvent.keyboard('{ArrowRight}');
    await expect.element(tile('深色')).toHaveFocus();
    expect(model.getState().values.theme).toBe(DARK_THEME_ID);
    await userEvent.keyboard('{ArrowLeft}');
    await expect.element(tile('夜')).toHaveFocus();
  });

  test('选的主题插件卸了：顶上说先用哪一套，那一格标「代用中」，配置没动', async () => {
    const { themes, model } = await showTab();
    const unregister = themes.register(createTestTheme(PAPER_ID, 'light', '纸'));
    await expect.element(tile('纸').getByText('插件的主题 · 浅色')).toBeVisible();
    await userEvent.click(tile('纸'));
    await act(async () => {
      await unregister();
    });
    await expect
      .element(
        page.getByText(
          `选的主题 ${PAPER_ID} 现在没有（插件没装或卸了），先用同是浅色的「浅色」。插件装回来自动换回去，配置没动。`,
        ),
      )
      .toBeVisible();
    await expect.element(tile('浅色').getByText('代用中')).toBeVisible();
    expect(model.getState().values.theme).toBe(PAPER_ID);
  });
});
