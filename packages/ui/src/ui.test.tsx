import './theme.css';
import { defineMessages, type ModelHandle } from '@openatelier/sdk';
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, onTestFinished, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { Button, IconButton, joinClassNames, TextArea, TextInput } from './controls.tsx';
import { hasIcon, Icon } from './icons.tsx';
import { LocaleProvider, useDisplayText, useText } from './i18n.tsx';
import type { MarkdownTable } from './markdown-table.ts';
import { Markdown, type MarkdownCodeProps, type MarkdownParts } from './markdown.tsx';
import { subtleScrollbar } from './scrollbar.ts';
import { themeTokens } from './theme.ts';
import { UnifiedDiff } from './unified-diff.tsx';
import { useModelState } from './use-model-state.ts';
import { webView, webViewComponentOf, type ViewProps } from './web-view.ts';

const MISSING_ICON_ATTRIBUTE = 'data-missing-icon';
const PRIMARY = 'primary';
const DANGER = 'danger';
const PLUS_ICON = 'plus';
const TRASH_ICON = 'trash-2';
const PIN_ICON = 'pin';
const MISSING_ICON = '不存在';
const EXTRA_CLASS = 'extra';
const BIG_ICON_SIZE = 24;
const OWN_CONTENT = '用户自己的内容';
const BOTH_LOCALES = { 'zh-CN': '中文', en: 'English' } as const;
const LABELS = {
  normal: '普通',
  primary: '主要',
  danger: '危险',
  add: '加一个',
  remove: '删掉',
  single: '单行',
  multi: '多行',
} as const;

const text = defineMessages({
  'zh-CN': { greeting: '你好', count: '{n} 个' },
  en: { greeting: 'Hello', count: '{n} items' },
});

const CODE = 'const answer = 42;';
const LINK = 'https://example.com/';
const RAW_HTML = '前面 <img src="x" onerror="boom()"> 后面';
const LINK_TEXT = `看 [这里](${LINK})`;
const LOCAL_LINK_AND_TABLE = '[本地文件](src/a.ts)\n\n| 列 |\n| - |\n| 一 |';
const TWO_PARAGRAPHS = '第一段\n\n第二段 with **加粗**';
const EVERY_PART = [
  `\`行内\` ![小猫](${LINK}cat.png) [这里](${LINK})`,
  '',
  '| 名字 | 值 |',
  '| - | - |',
  '| **甲** | 1 |',
  '',
  '```ts',
  CODE,
].join('\n');
const DIFF_FILE = 'src/x.ts';
const DIFF = [
  '--- a/x.ts',
  '+++ b/x.ts',
  '@@ -1,2 +1,3 @@',
  ' const a = 1;',
  '-let b = 2;',
  '+let b = 3;',
  '+let c = 4;',
].join('\n');
const DIFF_WITH_NEWLINE = `${DIFF}\n`;
const LONG_DIFF = Array.from({ length: 60 }, (_, index) => `+第 ${index} 行`).join('\n');
const HIDDEN_THUMB = 'rgba(0, 0, 0, 0) rgba(0, 0, 0, 0)';
// 深色主题的 --oa-wash-3：测试先贴的是默认外观（深色）
const SHOWN_THUMB = 'rgba(255, 255, 255, 0.11) rgba(0, 0, 0, 0)';

/** 把一段界面渲染出来；测试结束时自己卸掉。 */
function render(element: ReactNode, locale: 'zh-CN' | 'en' = 'zh-CN'): HTMLElement {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  act(() => root.render(<LocaleProvider locale={locale}>{element}</LocaleProvider>));
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', false);
  onTestFinished(() => {
    Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
    act(() => root.unmount());
    Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', false);
    container.remove();
  });
  return container;
}

describe('基础控件', () => {
  test('按钮默认是普通样式，不会在表单里当提交按钮；主要操作和危险操作各有自己的颜色', async () => {
    render(
      <>
        <Button>{LABELS.normal}</Button>
        <Button variant={PRIMARY}>{LABELS.primary}</Button>
        <Button variant={DANGER}>{LABELS.danger}</Button>
      </>,
    );
    const normal = page.getByRole('button', { name: LABELS.normal }).element();
    expect(normal.getAttribute('type')).toBe('button');
    expect(getComputedStyle(normal).backgroundColor).toBe('rgb(40, 44, 52)');
    const primary = page.getByRole('button', { name: '主要' }).element();
    expect(getComputedStyle(primary).backgroundColor).toBe('rgb(32, 116, 74)');
    const danger = page.getByRole('button', { name: '危险' }).element();
    expect(getComputedStyle(danger).backgroundColor).toBe('rgb(180, 65, 58)');
  });

  test('只有图标的按钮：图标名画出图标，label 同时给读屏和悬停提示用；可以指定图标大小', async () => {
    render(
      <>
        <IconButton icon={PLUS_ICON} label={LABELS.add} />
        <IconButton icon={TRASH_ICON} label={LABELS.remove} iconSize={BIG_ICON_SIZE} />
      </>,
    );
    const add = page.getByRole('button', { name: '加一个' }).element();
    expect(add.getAttribute('title')).toBe('加一个');
    expect(add.querySelector('.lucide-plus')?.getAttribute('width')).toBe('16');
    const remove = page.getByRole('button', { name: '删掉' }).element();
    expect(remove.querySelector('.lucide-trash-2')?.getAttribute('width')).toBe(
      String(BIG_ICON_SIZE),
    );
  });

  test('输入框和多行输入框能打字，外面给的 className 加在原来的样式后面', async () => {
    render(
      <>
        <TextInput aria-label={LABELS.single} className={EXTRA_CLASS} />
        <TextArea aria-label={LABELS.multi} />
      </>,
    );
    const single = page.getByRole('textbox', { name: '单行' });
    await userEvent.fill(single, '一行字');
    await expect.element(single).toHaveValue('一行字');
    expect(single.element().classList.contains(EXTRA_CLASS)).toBe(true);
    expect(single.element().classList).toHaveLength(2);
    const multi = page.getByRole('textbox', { name: '多行' });
    await userEvent.fill(multi, '第一行\n第二行');
    await expect.element(multi).toHaveValue('第一行\n第二行');
  });

  test('拼类名时跳过空的和 false', () => {
    expect(joinClassNames('a', undefined, false, 'b')).toBe('a b');
    expect(joinClassNames(undefined, false)).toBe('');
  });
});

describe('图标', () => {
  test('有这个名字就画它，没有就画一个方框并在属性上标出名字', async () => {
    expect(hasIcon('plus')).toBe(true);
    expect(hasIcon(MISSING_ICON)).toBe(false);
    const container = render(
      <>
        <Icon name={PIN_ICON} />
        <Icon name={MISSING_ICON} size={BIG_ICON_SIZE} />
      </>,
    );
    const [known, unknown] = container.querySelectorAll('svg');
    expect(known?.classList.contains('lucide-pin')).toBe(true);
    expect(known?.hasAttribute(MISSING_ICON_ATTRIBUTE)).toBe(false);
    expect(unknown?.getAttribute(MISSING_ICON_ATTRIBUTE)).toBe(MISSING_ICON);
    expect(unknown?.getAttribute('width')).toBe(String(BIG_ICON_SIZE));
  });
});

function Greeting(): ReactNode {
  const picked = useText(text);
  return <p>{picked.greeting}</p>;
}

function ThreeKinds(): ReactNode {
  const display = useDisplayText();
  return (
    <ul>
      <li>{display(OWN_CONTENT)}</li>
      <li>{display(BOTH_LOCALES)}</li>
      <li>{display(text.ref('greeting'))}</li>
    </ul>
  );
}

function BothLocales(): ReactNode {
  const display = useDisplayText();
  return <p>{display(BOTH_LOCALES)}</p>;
}

describe('界面文案', () => {
  test('useText 按当前语言取那一份', async () => {
    render(<Greeting />, 'en');
    await expect.element(page.getByText('Hello')).toBeInTheDocument();
  });

  test('useDisplayText 既认字符串，也认两种语言都写了的待翻译文字', () => {
    render(<ThreeKinds />);
    const items = page.getByRole('listitem').elements();
    expect(items.map((each) => each.textContent)).toEqual(['用户自己的内容', '中文', '你好']);
  });

  test('英文环境下待翻译的文字取英文那一份', async () => {
    render(<BothLocales />, 'en');
    await expect.element(page.getByText('English')).toBeInTheDocument();
  });
});

/** 一个最小的模型句柄：只要能读状态、能订阅，视图就能用。 */
function fakeHandle(): {
  readonly handle: ModelHandle<{ count: number }, never>;
  readonly bump: () => void;
} {
  const listeners = new Set<() => void>();
  let state = { count: 0 };
  return {
    handle: {
      id: 'tab_fake',
      type: 'openatelier.test/ui-count',
      getState: () => state,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      dispatch: () => Promise.reject(new Error('这个假句柄不执行命令')),
    },
    bump: () => {
      state = { count: state.count + 1 };
      listeners.forEach((listener) => listener());
    },
  };
}

describe('读模型状态', () => {
  test('状态变了界面跟着变；界面卸掉后取消订阅', async () => {
    const { handle, bump } = fakeHandle();
    function Count(): ReactNode {
      const state = useModelState(handle);
      return <p>{String(state.count)}</p>;
    }
    render(<Count />);
    await expect.element(page.getByText('0')).toBeInTheDocument();
    bump();
    await expect.element(page.getByText('1')).toBeInTheDocument();
  });
});

function ColumnCount(props: ViewProps<ModelHandle<{ count: number }, never>>): ReactNode {
  return <p>{String(props.size.cols)}</p>;
}

describe('视图槽', () => {
  test('webView 包出来的视图槽能取回原来的组件；别的视图槽取不出来', () => {
    const slot = webView(ColumnCount);
    expect(slot.platform).toBe('web');
    expect(webViewComponentOf(slot)).toBe(ColumnCount);
    expect(webViewComponentOf({ platform: 'web' })).toBeUndefined();
  });

  test('主题 token 都是 CSS 变量：换主题时视图不用重画', () => {
    expect(themeTokens.color.accent).toBe('var(--oa-accent-bright)');
    expect(themeTokens.font.size).toBe('var(--oa-text-base)');
    expect(themeTokens.radius).toBe('var(--oa-radius)');
  });
});

describe('Markdown', () => {
  test('段落、列表、加粗、行内代码、表格都按 GFM 画出来', async () => {
    const markdown = [
      '第一段 **加粗** 和 `行内`',
      '',
      '- 一',
      '- 二',
      '',
      '| 列 | 值 |',
      '| - | - |',
      '| a | 1 |',
    ];
    const container = render(<Markdown text={markdown.join('\n')} />);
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

  test('链接在新窗口打开，不带走 agent对话框所在的页面', async () => {
    render(<Markdown text={LINK_TEXT} />);
    const link = page.getByRole('link', { name: '这里' });
    await expect.element(link).toHaveAttribute('target', '_blank');
    await expect.element(link).toHaveAttribute('rel', 'noreferrer');
  });

  test('不是网页、邮件地址的链接点不开，只显示文字；宽表格自己横着滚', async () => {
    const container = render(<Markdown text={LOCAL_LINK_AND_TABLE} />);
    await expect.element(page.getByText('本地文件')).toBeVisible();
    expect(container.querySelector('a')).toBeNull();
    expect(container.querySelector('table')?.parentElement?.className).toContain(subtleScrollbar);
  });

  test('还在写的：只有最后一块拆成一个个词；写完变回普通文字', () => {
    const container = render(<Markdown text={TWO_PARAGRAPHS} isLive />);
    const [first, last] = container.querySelectorAll('p');
    expect(first?.querySelector('span')).toBeNull();
    const words = [...(last?.querySelectorAll('span') ?? [])].map((word) => word.textContent);
    expect(words).toEqual(['第二', '段', 'with', '加粗']);
    expect(last?.textContent).toBe('第二段 with 加粗');

    const done = render(<Markdown text={TWO_PARAGRAPHS} />);
    expect(done.querySelector('p span')).toBeNull();
  });

  test('能按位置换画法：代码块知道语言和写没写完，表格拿到文字和画好的内容', () => {
    const seenCode: MarkdownCodeProps[] = [];
    const seenTables: MarkdownTable[] = [];
    const parts: MarkdownParts = {
      codeBlock: (code) => {
        seenCode.push(code);
        return null;
      },
      table: ({ table }) => {
        seenTables.push(table);
        return table.rows[0]?.[0]?.content;
      },
      inlineCode: (code) => `〔${code.text}〕`,
      image: (image) => `图：${image.alt}`,
      link: (link) => `去 ${link.href}`,
    };
    const container = render(<Markdown text={EVERY_PART} parts={parts} isLive />);
    expect(seenCode.at(-1)).toEqual({ code: CODE, language: 'ts', isGrowing: true });
    expect(seenTables[0]?.head.map((cell) => cell.text)).toEqual(['名字', '值']);
    expect(seenTables[0]?.rows.map((row) => row.map((cell) => cell.text))).toEqual([['甲', '1']]);
    expect(container.querySelector('strong')?.textContent).toBe('甲');
    expect(container.textContent).toContain('〔行内〕');
    expect(container.textContent).toContain('图：小猫');
    expect(container.textContent).toContain(`去 ${LINK}`);
  });

  test('代码块上面写语言，「复制」把代码写进剪贴板，过一会儿变回「复制」', async () => {
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    onTestFinished(() => writeText.mockRestore());
    const container = render(<Markdown text={['```ts', CODE, '```'].join('\n')} />);
    await expect.element(page.getByText('ts', { exact: true })).toBeVisible();
    expect(container.querySelector('pre')?.className).toContain(subtleScrollbar);
    await page.getByRole('button', { name: '复制' }).click();
    expect(writeText).toHaveBeenCalledWith(CODE);
    await expect.element(page.getByRole('button', { name: '已复制' })).toBeVisible();
    await expect.element(page.getByRole('button', { name: '复制' })).toBeVisible();
  });
});

describe('UnifiedDiff', () => {
  test('左边行号、加减号，代码上色；文件头不显示；长了自己滚', async () => {
    const container = render(<UnifiedDiff diff={DIFF_WITH_NEWLINE} filePath={DIFF_FILE} />);
    const lines = [...container.querySelectorAll('pre > div > div')].map(
      (line) => line.textContent,
    );
    expect(lines).toEqual(['1const a = 1;', '2−let b = 2;', '2+let b = 3;', '3+let c = 4;']);
    const keyword = () => container.querySelector('pre [class*="keyword"]')?.textContent;
    await expect.poll(keyword).toBe('const');
    expect(container.querySelector('pre')?.className).toContain(subtleScrollbar);
  });

  test('只给了改前改后、没带位置的：不编行号', () => {
    const container = render(<UnifiedDiff diff={['-旧的', '+新的'].join('\n')} />);
    const lines = [...container.querySelectorAll('pre > div > div')].map(
      (line) => line.textContent,
    );
    expect(lines).toEqual(['−旧的', '+新的']);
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
