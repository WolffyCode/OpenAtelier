// 「外观 › 字体」和挑字体那一层的组件测试：真的外观服务接内存配置，把两层画出来核对（需求 0104、0287）
import '@openatelier/ui/theme.css';
import type { ConfigProblem } from '@openatelier/sdk';
import {
  createMemoryConfig,
  createRecordingClipboard,
  createRecordingOpen,
  createTestAppearance,
  createTestModel,
} from '@openatelier/testkit';
import { act } from 'react';
import { describe, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { createFontChoiceModel, FONT_CHOICE_KIND, fontsModelOf } from '../models/fonts.ts';
import { FontChoiceView } from './font-choice-view.tsx';
import { FontsView } from './fonts-view.tsx';
import { mountView, viewProps } from './view-testing.tsx';

const BOX = { width: 800, height: 1400, cols: 0, rows: 0 };
const TOO_BIG: ConfigProblem = {
  kind: 'invalid',
  file: '/data/config/appearance.json',
  path: ['uiFontSize'],
  position: { line: 4, column: 17 },
};

async function showFonts() {
  const config = createMemoryConfig();
  const services = createTestAppearance({ config });
  const { open, requests } = createRecordingOpen();
  const clipboard = createRecordingClipboard();
  const model = await createTestModel(
    fontsModelOf(services.api),
    {},
    { config, open, clipboard: clipboard.clipboard },
  );
  mountView(<FontsView {...viewProps(model, BOX)} />, { height: BOX.height });
  return { config, model, requests, clipboard };
}

/** 一行设置，按名字找（名字后面可能跟着「文件里写错了」）。 */
function rowOf(title: string): HTMLElement {
  const rows = [...document.querySelectorAll<HTMLElement>('[data-settings-row]')];
  const row = rows.find((each) => (each.textContent ?? '').startsWith(title));
  if (row === undefined) {
    throw new Error(`没找到「${title}」那一行`);
  }
  return row;
}

function buttonIn(title: string, name: string): HTMLButtonElement | null {
  const button = rowOf(title).querySelector(`button[aria-label="${name}"]`);
  return button instanceof HTMLButtonElement ? button : null;
}

describe('「外观 › 字体」（需求 0287）', () => {
  test('三节加预览：界面字体、界面字号、内容字号、代码字体、代码字号；字体那两行往下开、用它自己的字写', async () => {
    const { requests } = await showFonts();
    for (const title of ['界面', '内容', '代码', '预览']) {
      await expect.element(page.getByRole('heading', { level: 3, name: title })).toBeVisible();
    }
    const codeFont = page.getByRole('button', { name: /^代码字体/ });
    await expect.element(codeFont).toMatchTextContent(/默认$/);
    await userEvent.click(codeFont);
    expect(requests).toEqual([{ kind: FONT_CHOICE_KIND, target: { item: 'codeFont' } }]);
    await expect.element(page.getByText('卡片标题')).toBeVisible();
    await expect.element(page.getByText('界面 14 px · 内容 14 px · 代码 12 px')).toBeVisible();
  });

  test('界面字号那一行写出现在的小字、正文、标题、列表行高；加一号跟着变、标改过', async () => {
    const { config } = await showFonts();
    await expect
      .element(
        page.getByText(
          '导航、列表、按钮和标签；现在小字 11 / 12、正文 14、标题 16；列表行高 23 / 27',
        ),
      )
      .toBeVisible();
    await userEvent.click(buttonIn('界面字号', '大一号') ?? document.body);
    await expect
      .element(
        page.getByText(
          '导航、列表、按钮和标签；现在小字 11 / 13、正文 15、标题 17；列表行高 25 / 29',
        ),
      )
      .toBeVisible();
    await expect.element(page.getByRole('textbox', { name: '界面字号' })).toHaveValue('15');
    expect(rowOf('界面字号').dataset['changed']).toBe('true');
    expect(config.updates.at(-1)?.changes).toEqual([
      { op: 'set', path: ['uiFontSize'], value: 15 },
    ]);
  });

  test('改过的能单独恢复默认，提示写默认值；「界面」右边的全部恢复默认一次五项', async () => {
    const { config } = await showFonts();
    const resetAll = page.getByRole('button', { name: '全部恢复默认' });
    await expect.element(resetAll).not.toBeInTheDocument();
    expect(buttonIn('内容字号', '恢复默认')).toBeNull();
    act(() => config.write('appearance', { contentFontSize: 18, codeFont: 'Menlo' }));
    await expect.poll(() => rowOf('内容字号').dataset['changed']).toBe('true');
    expect(rowOf('界面字号').dataset['changed']).toBe('false');
    expect(buttonIn('内容字号', '恢复默认')?.title).toBe('恢复默认：14 px');
    await userEvent.click(buttonIn('内容字号', '恢复默认') ?? document.body);
    await expect.element(page.getByRole('textbox', { name: '内容字号' })).toHaveValue('14');
    await userEvent.click(resetAll);
    await expect
      .element(page.getByRole('button', { name: /^代码字体/ }))
      .toMatchTextContent(/默认$/);
    await expect.element(resetAll).not.toBeInTheDocument();
  });

  test('配置项名：悬停一行点「{ }」拷进剪贴板', async () => {
    const { clipboard } = await showFonts();
    await userEvent.hover(page.getByText('代码字号', { exact: true }));
    await userEvent.click(
      page.getByRole('button', { name: '配置项 appearance.codeFontSize，点一下拷贝' }),
    );
    await expect.poll(() => clipboard.writes).toEqual(['appearance.codeFontSize']);
  });

  test('字号到了范围的头那一头的按钮灰掉；输了范围外的数改成边界存、框抖一下；不是数回到原来的', async () => {
    const { config } = await showFonts();
    act(() => config.write('appearance', { codeFontSize: 22 }));
    await expect.poll(() => buttonIn('代码字号', '大一号')?.disabled).toBe(true);
    expect(buttonIn('代码字号', '小一号')?.disabled).toBe(false);
    const input = page.getByRole('textbox', { name: '界面字号' });
    await userEvent.click(input);
    await userEvent.keyboard('abc{Enter}');
    await expect.element(input).toHaveValue('14');
    expect(config.updates).toHaveLength(0);
    await userEvent.keyboard('30{Enter}');
    await expect.element(input).toHaveValue('21');
    expect(input.element().parentElement?.getAnimations()).toHaveLength(1);
    await expect.poll(() => buttonIn('界面字号', '大一号')?.disabled).toBe(true);
    expect(config.updates.at(-1)?.changes).toEqual([
      { op: 'set', path: ['uiFontSize'], value: 21 },
    ]);
  });

  test('文件里写错了：顶上说出文件和位置，那一行标「文件里写错了」、能恢复默认', async () => {
    const { config } = await showFonts();
    act(() => config.setProblems('appearance', [TOO_BIG]));
    await expect.element(page.getByRole('alert').getByText(TOO_BIG.file)).toBeVisible();
    await expect.element(page.getByText('第 4 行的 uiFontSize 写得不对，当没写。')).toBeVisible();
    expect(rowOf('界面字号').textContent).toMatch(/文件里写错了/);
    expect(buttonIn('界面字号', '恢复默认')).not.toBeNull();
  });
});

async function showChoice() {
  const config = createMemoryConfig();
  const model = await createTestModel(createFontChoiceModel(), { item: 'codeFont' }, { config });
  mountView(<FontChoiceView {...viewProps(model, BOX)} />, { height: BOX.height });
  return { config, model };
}

describe('挑字体那一层（需求 0287）', () => {
  test('默认一节、按通常在哪儿有分节的候选，每个用它自己的字写；选了打勾、马上存、留在这一层', async () => {
    const { model } = await showChoice();
    for (const title of [
      '默认',
      'Mac 自带',
      'Mac、Windows 都有',
      'Windows 自带',
      'Windows 11 自带',
      '自定义',
    ]) {
      await expect.element(page.getByRole('heading', { level: 3, name: title })).toBeVisible();
    }
    const menlo = page.getByRole('radio', { name: /^Menlo/ });
    expect(menlo.element().querySelector('span span')?.getAttribute('style')).toMatch(
      /font-family: Menlo/,
    );
    await expect
      .element(page.getByRole('radio', { name: /^默认/ }))
      .toHaveAttribute('aria-checked', 'true');
    await userEvent.click(menlo);
    await expect.poll(() => model.getState().font).toBe('Menlo');
    await expect.element(menlo).toHaveAttribute('aria-checked', 'true');
    await expect
      .element(page.getByRole('radio', { name: /^默认/ }))
      .toHaveAttribute('aria-checked', 'false');
  });

  test('自定义：写了「用这一串」才存；现在用的是自己写的，说明里写出来', async () => {
    const { model } = await showChoice();
    const field = page.getByRole('textbox', { name: '直接写字体名' });
    await userEvent.fill(field, 'JetBrains Mono, Menlo');
    expect(model.getState().font).toBe('');
    await userEvent.click(page.getByRole('button', { name: '用这一串' }));
    await expect.poll(() => model.getState().font).toBe('JetBrains Mono, Menlo');
    await expect
      .element(page.getByText(/现在用的是自己输入的：JetBrains Mono, Menlo/))
      .toBeVisible();
    await expect.element(field).toHaveValue('JetBrains Mono, Menlo');
  });
});
