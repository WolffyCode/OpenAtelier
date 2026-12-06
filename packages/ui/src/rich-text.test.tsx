import './theme.css';
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, onTestFinished, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { LocaleProvider } from './i18n.tsx';
import { Markdown } from './markdown.tsx';
import { subtleScrollbar } from './scrollbar.ts';
import { countDiffLines, UnifiedDiff } from './unified-diff.tsx';

const CODE = 'const answer = 42;';
const LINK = 'https://example.com/';
const LOCALE = 'zh-CN';
const RAW_HTML = '前面 <img src="x" onerror="boom()"> 后面';
const LINK_TEXT = `看 [这里](${LINK})`;
const DIFF = [
  '--- a/x.ts',
  '+++ b/x.ts',
  '@@ -1,2 +1,2 @@',
  ' 不变',
  '-删掉',
  '+加上',
  '+又加',
].join('\n');
const DIFF_WITH_NEWLINE = `${DIFF}\n`;
const LONG_DIFF = Array.from({ length: 60 }, (_, index) => `+第 ${index} 行`).join('\n');
const HIDDEN_THUMB = 'rgba(0, 0, 0, 0) rgba(0, 0, 0, 0)';
const SHOWN_THUMB = 'rgba(255, 255, 255, 0.13) rgba(0, 0, 0, 0)';

// 画进页面里的一块；用例结束时卸掉
function render(element: ReactNode): HTMLElement {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  act(() => root.render(<LocaleProvider locale={LOCALE}>{element}</LocaleProvider>));
  onTestFinished(() => {
    act(() => root.unmount());
    container.remove();
  });
  return container;
}

describe('Markdown', () => {
  test('段落、列表、加粗、行内代码、表格都按 GFM 画出来', async () => {
    const text = [
      '第一段 **加粗** 和 `行内`',
      '',
      '- 一',
      '- 二',
      '',
      '| 列 | 值 |',
      '| - | - |',
      '| a | 1 |',
    ];
    const container = render(<Markdown text={text.join('\n')} />);
    await expect.element(page.getByText('加粗')).toBeVisible();
    expect(container.querySelector('strong')?.textContent).toBe('加粗');
    expect(container.querySelector('p code')?.textContent).toBe('行内');
    expect(container.querySelectorAll('li')).toHaveLength(2);
    expect(container.querySelector('td')?.textContent).toBe('a');
  });

  test('原始 HTML 不执行，只是不画出来', async () => {
    const container = render(<Markdown text={RAW_HTML} />);
    await expect.element(page.getByText(/前面/u)).toBeVisible();
    expect(container.querySelector('img')).toBeNull();
  });

  test('链接在新窗口打开，不带走对话卡所在的页面', async () => {
    render(<Markdown text={LINK_TEXT} />);
    const link = page.getByRole('link', { name: '这里' });
    await expect.element(link).toHaveAttribute('target', '_blank');
    await expect.element(link).toHaveAttribute('rel', 'noreferrer');
  });

  test('代码块右上角「复制」把画出来的代码写进剪贴板，过一会儿变回「复制」', async () => {
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    onTestFinished(() => writeText.mockRestore());
    const container = render(<Markdown text={['```ts', CODE, '```'].join('\n')} />);
    expect(container.querySelector('pre')?.className).toContain(subtleScrollbar);
    await page.getByRole('button', { name: '复制' }).click();
    expect(writeText).toHaveBeenCalledWith(`${CODE}\n`);
    await expect.element(page.getByRole('button', { name: '已复制' })).toBeVisible();
    await expect.element(page.getByRole('button', { name: '复制' })).toBeVisible();
  });
});

describe('UnifiedDiff', () => {
  test('加的行绿、删的行红，文件头和没变的灰；长了自己滚，滚动条照统一规则', () => {
    const container = render(<UnifiedDiff diff={DIFF_WITH_NEWLINE} />);
    const lines = [...container.querySelectorAll('pre > span')];
    expect(lines.map((line) => line.textContent)).toEqual(DIFF.split('\n'));
    const classOf = (text: string) => lines.find((line) => line.textContent === text)?.className;
    expect(classOf('+加上')).toBe(classOf('+又加'));
    expect(classOf('+加上')).not.toBe(classOf('-删掉'));
    expect(classOf('+++ b/x.ts')).toBe(classOf(' 不变'));
    expect(container.querySelector('pre')?.className).toContain(subtleScrollbar);
  });

  test('数加了几行、删了几行，不算 +++、--- 两行文件头', () => {
    expect(countDiffLines(DIFF)).toEqual({ added: 2, removed: 1 });
    expect(countDiffLines('')).toEqual({ added: 0, removed: 0 });
  });

  test('滚动条平时看不见，鼠标移进去才出一条半透明的细条', async () => {
    const container = render(<UnifiedDiff diff={LONG_DIFF} />);
    const diff = container.querySelector('pre');
    if (diff === null) {
      throw new Error('没画出 diff');
    }
    expect(diff.scrollHeight).toBeGreaterThan(diff.clientHeight);
    expect(getComputedStyle(diff).scrollbarWidth).toBe('thin');
    expect(getComputedStyle(diff).scrollbarColor).toBe(HIDDEN_THUMB);
    await userEvent.hover(diff);
    expect(getComputedStyle(diff).scrollbarColor).toBe(SHOWN_THUMB);
  });
});
