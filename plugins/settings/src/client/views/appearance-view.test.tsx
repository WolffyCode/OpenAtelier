// 「外观」页签的组件测试：真的主题登记表和外观服务接内存配置，把页签画出来核对（需求 0104）
import '@openatelier/ui/theme.css';
import {
  DARK_THEME_ID,
  LIGHT_THEME_ID,
  SYSTEM_THEME,
  type ConfigProblem,
  type ThemeKind,
} from '@openatelier/sdk';
import {
  createMemoryConfig,
  createTestAppearance,
  createTestModel,
  createTestTheme,
} from '@openatelier/testkit';
import { act } from 'react';
import { describe, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { appearanceModel } from '../models/appearance.ts';
import { AppearanceView } from './appearance-view.tsx';
import { mountView, viewProps } from './view-testing.tsx';

const BOX = { width: 1100, height: 900, cols: 0, rows: 0 };
const PAPER_ID = 'alice.themes/paper';
const NIGHT_ID = 'alice.themes/night';
const TOO_BIG: ConfigProblem = {
  kind: 'invalid',
  file: '/data/config/appearance.json',
  path: ['uiFontSize'],
  position: { line: 4, column: 17 },
};

async function showTab(systemKind: ThemeKind = 'dark') {
  const config = createMemoryConfig();
  const services = createTestAppearance({ config, systemKind });
  const model = await createTestModel(
    appearanceModel,
    {},
    { config, themes: services.themes, appearance: services.appearance },
  );
  mountView(<AppearanceView {...viewProps(model, BOX)} />, { height: BOX.height });
  return { config, model, ...services };
}

const tile = (name: string) => page.getByRole('radio', { name: new RegExp(`^${name}`) });

/** 设置里的一行：按它写出的配置名找，名字后面的标记变了也找得到。 */
function rowOf(item: string): HTMLElement {
  const rows = [...document.querySelectorAll<HTMLElement>('[data-settings-row]')];
  const found = rows.find(
    (each) => each.querySelector('code')?.textContent === `appearance.${item}`,
  );
  if (found === undefined) {
    throw new Error(`没找到 appearance.${item} 那一行`);
  }
  return found;
}

function buttonIn(item: string, name: string): HTMLButtonElement {
  const button = rowOf(item).querySelector(`button[aria-label="${name}"]`);
  if (!(button instanceof HTMLButtonElement)) {
    throw new Error(`appearance.${item} 那一行没有「${name}」`);
  }
  return button;
}

const textOf = (item: string): string => rowOf(item).textContent ?? '';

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
      .element(page.getByText('主题、字体和字号；改了马上生效，所有窗口一起变'))
      .toBeVisible();
    const radios = page.getByRole('radiogroup', { name: '主题' }).getByRole('radio');
    expect(
      radios.elements().map((each) => each.querySelector('[class*="tileName"]')?.textContent),
    ).toEqual(['浅色', '深色正在用', '跟随系统']);
    for (const [name, id] of [
      ['浅色', LIGHT_THEME_ID],
      ['深色', DARK_THEME_ID],
    ] as const) {
      const thumb = tile(name).element().querySelector('[class*="thumb_"]');
      const colors = themes.get(id)?.colors;
      expect(thumb === null ? '' : getComputedStyle(thumb).backgroundColor).toBe(
        computedColor(colors?.chrome ?? ''),
      );
      const card = tile(name).element().querySelector('[class*="thumbCard"]');
      expect(card === null ? '' : getComputedStyle(card).backgroundColor).toBe(
        computedColor(colors?.island ?? ''),
      );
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
    await expect.element(page.getByText('改过')).toBeVisible();
    await userEvent.click(tile('深色'));
    expect(config.updates.flatMap(({ changes }) => changes)).toEqual([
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

  test('界面字号那一行写出现在的小字、正文、标题、列表行高；加一号跟着变', async () => {
    const { config } = await showTab();
    await expect
      .element(
        page.getByText(
          '导航、列表、按钮和标签；现在小字 12 / 14、正文 16、标题 18；列表行高 26 / 30',
        ),
      )
      .toBeVisible();
    await userEvent.click(buttonIn('uiFontSize', '大一号'));
    await expect
      .element(
        page.getByText(
          '导航、列表、按钮和标签；现在小字 13 / 15、正文 17、标题 19；列表行高 28 / 32',
        ),
      )
      .toBeVisible();
    await expect.element(page.getByRole('textbox', { name: '界面字号' })).toHaveValue('17');
    expect(textOf('uiFontSize')).toMatch(/^界面字号改过/);
    expect(config.updates.at(-1)?.changes).toEqual([
      { op: 'set', path: ['uiFontSize'], value: 17 },
    ]);
  });

  test('每行写出配置名；改过的标「改过」、能单独恢复默认；全部恢复默认一次五项', async () => {
    const { config } = await showTab();
    for (const key of [
      'theme',
      'uiFont',
      'uiFontSize',
      'contentFontSize',
      'codeFont',
      'codeFontSize',
    ]) {
      await expect.element(page.getByText(`appearance.${key}`, { exact: true })).toBeVisible();
    }
    const resetAll = page.getByRole('button', { name: '全部恢复默认' });
    await expect.element(resetAll).toBeDisabled();
    act(() =>
      config.write('appearance', { contentFontSize: 18, codeFont: 'Menlo', theme: LIGHT_THEME_ID }),
    );
    await expect.poll(() => textOf('contentFontSize')).toMatch(/^内容字号改过/);
    expect(textOf('uiFontSize')).not.toMatch(/改过/);
    expect(buttonIn('uiFontSize', '恢复默认').disabled).toBe(true);
    await userEvent.click(buttonIn('contentFontSize', '恢复默认'));
    await expect.element(page.getByRole('textbox', { name: '内容字号' })).toHaveValue('14');
    await userEvent.click(resetAll);
    await expect.element(page.getByRole('combobox', { name: '代码字体' })).toHaveValue('');
    await expect.element(tile('浅色')).toHaveAttribute('aria-checked', 'true');
    await expect.element(resetAll).toBeDisabled();
  });

  test('字号到了范围的头那一头的按钮灰掉；输了范围外的数改成边界存、框抖一下；不是数回到原来的', async () => {
    const { config } = await showTab();
    act(() => config.write('appearance', { codeFontSize: 22 }));
    await expect.poll(() => buttonIn('codeFontSize', '大一号').disabled).toBe(true);
    expect(buttonIn('codeFontSize', '小一号').disabled).toBe(false);
    const input = page.getByRole('textbox', { name: '界面字号' });
    await userEvent.click(input);
    await userEvent.keyboard('abc{Enter}');
    await expect.element(input).toHaveValue('16');
    expect(config.updates).toHaveLength(0);
    await userEvent.keyboard('30{Enter}');
    await expect.element(input).toHaveValue('21');
    expect(input.element().parentElement?.getAnimations()).toHaveLength(1);
    await expect.poll(() => buttonIn('uiFontSize', '大一号').disabled).toBe(true);
    expect(config.updates.at(-1)?.changes).toEqual([
      { op: 'set', path: ['uiFontSize'], value: 21 },
    ]);
  });

  test('文件里写错了：顶上说出文件和位置，那一行标「文件里写错了」、能恢复默认', async () => {
    const { config } = await showTab();
    act(() => config.setProblems('appearance', [TOO_BIG]));
    await expect.element(page.getByRole('alert').getByText(TOO_BIG.file)).toBeVisible();
    await expect.element(page.getByText('第 4 行的 uiFontSize 写得不对，当没写。')).toBeVisible();
    expect(textOf('uiFontSize')).toMatch(/^界面字号文件里写错了/);
    expect(buttonIn('uiFontSize', '恢复默认').disabled).toBe(false);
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

  test('从下拉里选代码字体就存；候选右边写它通常在哪儿有', async () => {
    const { model } = await showTab();
    const picker = page.getByRole('combobox', { name: '代码字体' });
    await expect.element(picker).toHaveAttribute('placeholder', '默认（Monaco）');
    await userEvent.click(picker);
    const list = page.getByRole('listbox', { name: '代码字体' });
    await expect
      .element(list.getByRole('option', { name: /Cascadia Mono/ }))
      .toHaveTextContent('Cascadia MonoWindows 11 自带');
    await userEvent.click(list.getByRole('option', { name: /^Menlo/ }));
    await expect.poll(() => model.getState().values.codeFont).toBe('Menlo');
    await expect.poll(() => textOf('codeFont')).toMatch(/^代码字体改过/);
  });
});
