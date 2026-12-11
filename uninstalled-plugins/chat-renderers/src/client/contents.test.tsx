import { LIGHT_THEME_ID, type ChatItem } from '@openatelier/sdk';
import { describe, expect, onTestFinished, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { BASE, renderItem, renderRequest, setAppearance, show } from './renderer-testing.tsx';
import { ZoomablePicture } from './views/lightbox.tsx';

type ToolKind = Extract<ChatItem, { data: { callId: string } }>['kind'];

const EXPANDED = { isExpanded: true };
// 节点的底取卡片底色：深色、浅色内置主题的 island
const DARK_NODE_FILL = '#282c34';
const LIGHT_NODE_FILL = '#ffffff';
// 图表的前两种颜色：深色内置主题的 chart-1、chart-2
const CHART_1 = 'rgb(51, 140, 237)';
const CHART_2 = 'rgb(231, 102, 36)';
const PIXEL = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const BROKEN = 'data:image/png;base64,AAAA';
const CAT = '小猫';
const MISSING = '图不在了';
const TABLE = [
  '| 屏数 | 改之前 | 改之后 |',
  '| - | - | - |',
  '| 1 屏 | 14 ms | 11 ms |',
  '| 10 屏 | 41 ms | 14 ms |',
  '| 5 屏 | 22 ms | 13 ms |',
].join('\n');
const FAILED_TESTS = [
  ' FAIL  src/slide.test.ts > 输入框不跳',
  "AssertionError: expected 'b' to be 'a'",
  '',
  '- Expected',
  '+ Received',
  '',
  '- 想要的值',
  '+ 实际的值',
  '',
  ' ❯ src/slide.test.ts:14:3',
  '',
  '      Tests  1 failed | 2 passed (3)',
].join('\n');
const CRASH = [
  'TypeError: 坏了',
  '    at slide (/repo/src/slide.ts:18:9)',
  '    at commitRoot (/repo/node_modules/react-dom/index.js:1:2)',
].join('\n');

function reply(text: string): ChatItem {
  return { ...BASE, id: 'seq:reply', kind: 'message.assistant', data: { text } };
}

function shellItem(
  output: string,
  state: { status: 'running' | 'completed'; exitCode: number | null },
): ChatItem {
  const detail = { type: 'shell' as const, command: 'pnpm test', output, exitCode: state.exitCode };
  const data = { callId: 'c', name: 'Bash', status: state.status, error: null, detail };
  return { ...BASE, id: 'seq:shell', kind: 'tool.shell', data };
}

function doneTool(name: string) {
  return { callId: name, name, status: 'completed' as const, error: null };
}

function cellsOfColumn(column: number): (string | null)[] {
  return [...document.querySelectorAll('tbody tr')].map(
    (row) => row.children[column]?.textContent ?? null,
  );
}

describe('命令', () => {
  test('在跑时露出最后几行输出，颜色码不显示', async () => {
    const lines = Array.from({ length: 12 }, (_line, index) => `第 ${index} 行`);
    const output = `${lines.join('\n')}\n\u001B[32m绿的\u001B[0m`;
    const { container } = renderItem(shellItem(output, { status: 'running', exitCode: null }));
    const live = container.querySelector('pre')?.textContent ?? '';
    expect(live.split('\n')).toHaveLength(8);
    expect(live.endsWith('第 11 行\n绿的')).toBe(true);
  });

  test('跑的是测试：那一行写几条没过，点开有想要和实际、位置能复制；原始输出还在', async () => {
    const item = shellItem(FAILED_TESTS, { status: 'completed', exitCode: 1 });
    const { copy } = renderItem(item, EXPANDED);
    await expect.element(page.getByText('· 2 条过了，1 条没过')).toBeVisible();
    await expect.element(page.getByText('src/slide.test.ts > 输入框不跳').first()).toBeVisible();
    await expect.element(page.getByText('想要的值', { exact: true })).toBeVisible();
    await expect.element(page.getByText('实际的值', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: /slide\.test\.ts/u }).click();
    expect(copy).toHaveBeenCalledWith('src/slide.test.ts:14');
    await expect.element(page.getByText(/\$ pnpm test/u)).toBeVisible();
  });

  test('没成功的命令，输出在报错里：照样认出测试结果，不露出包装', async () => {
    const item = shellItem('', { status: 'completed', exitCode: null });
    if (item.kind !== 'tool.shell') {
      throw new Error('不是命令');
    }
    const error = {
      type: 'tool_result',
      content: `Exit code 1\n\n${FAILED_TESTS}`,
      is_error: true,
    };
    renderItem({ ...item, data: { ...item.data, status: 'failed', error } }, EXPANDED);
    await expect.element(page.getByText('· 2 条过了，1 条没过')).toBeVisible();
    await expect.element(page.getByText('想要的值', { exact: true })).toBeVisible();
    expect(page.getByText(/tool_result/u).elements()).toHaveLength(0);
  });

  test('输出里有调用栈：自己的代码先看到，依赖里的点开才看', async () => {
    renderItem(shellItem(CRASH, { status: 'completed', exitCode: 1 }), EXPANDED);
    await expect.element(page.getByText('· 退出码 1')).toBeVisible();
    await expect.element(page.getByText('坏了', { exact: true })).toBeVisible();
    await expect.element(page.getByText('slide', { exact: true })).toBeVisible();
    expect(page.getByText('commitRoot', { exact: true }).elements()).toHaveLength(0);
    await page.getByRole('button', { name: '依赖里的 1 层，点开看' }).click();
    await expect.element(page.getByText('commitRoot', { exact: true })).toBeVisible();
  });

  test('调用栈里点文件，拷贝的是完整路径加行号，悬停也是完整的', async () => {
    const { copy } = renderItem(shellItem(CRASH, { status: 'completed', exitCode: 1 }), EXPANDED);
    const file = page.getByRole('button', { name: /slide\.ts/u });
    await expect
      .element(file)
      .toHaveAttribute('title', expect.stringMatching(/^\/repo\/src\/slide\.ts:18/u));
    await file.click();
    expect(copy).toHaveBeenCalledWith('/repo/src/slide.ts:18');
  });
});

describe('文件和别的工具', () => {
  test('读文件：行号从读的那一行算，超过 12 行先露一段', async () => {
    const content = Array.from({ length: 20 }, (_line, index) => `const v${index} = 1;`).join('\n');
    const detail = { type: 'read' as const, filePath: '/repo/src/a.ts', content, offset: 40 };
    const { container } = renderItem(
      { ...BASE, id: 'seq:read', kind: 'tool.read', data: { ...doneTool('Read'), detail } },
      EXPANDED,
    );
    await expect.element(page.getByText('src/a.ts', { exact: true })).toBeVisible();
    const lines = () => [...container.querySelectorAll('pre > div > div')];
    expect(lines()).toHaveLength(12);
    expect(lines()[0]?.textContent).toBe('40const v0 = 1;');
    await page.getByRole('button', { name: '展开全部 20 行' }).click();
    expect(lines()).toHaveLength(20);
  });

  test('写 Markdown：先给排好版的，能切到源码', async () => {
    const detail = { type: 'write' as const, filePath: 'README.md', content: '# 标题\n\n正文' };
    renderItem(
      { ...BASE, id: 'seq:write', kind: 'tool.write', data: { ...doneTool('Write'), detail } },
      EXPANDED,
    );
    await expect.element(page.getByRole('heading', { name: '标题' })).toBeVisible();
    await page.getByRole('button', { name: '源码' }).click();
    await expect.element(page.getByText('# 标题')).toBeVisible();
    await page.getByRole('button', { name: '排好版的' }).click();
    await expect.element(page.getByRole('heading', { name: '标题' })).toBeVisible();
  });

  test('搜网页：一条条来源，在新窗口打开', async () => {
    const webResults = [{ title: 'FLIP 动画', url: 'https://www.example.com/flip' }];
    const detail = { type: 'search' as const, query: 'flip', webResults };
    renderItem(
      { ...BASE, id: 'seq:web', kind: 'tool.search', data: { ...doneTool('WebSearch'), detail } },
      EXPANDED,
    );
    const link = page.getByRole('link', { name: /FLIP 动画/u });
    await expect.element(link).toHaveAttribute('href', 'https://www.example.com/flip');
    await expect.element(link).toHaveAttribute('target', '_blank');
    await expect.element(page.getByText('example.com')).toBeVisible();
  });

  test('没有专门样子的工具：名字写清是哪个服务，包着的 JSON 拆开、能收起', async () => {
    const issue = JSON.stringify({ number: 128, labels: ['界面'] });
    const output = { content: [{ type: 'text', text: issue }] };
    const detail = { type: 'unknown' as const, input: { id: 128 }, output };
    const kind: ToolKind = 'tool.unknown';
    const data = { ...doneTool('mcp__github__get_issue'), detail };
    renderItem({ ...BASE, id: 'seq:mcp', kind, data }, EXPANDED);
    await expect.element(page.getByText('github · get_issue')).toBeVisible();
    await expect.element(page.getByText('界面')).toBeVisible();
    await page.getByRole('button', { name: /labels: 1 项/u }).click();
    expect(page.getByText('界面').elements()).toHaveLength(0);
  });
});

describe('回复里的内容', () => {
  test('文件画成标签，点一下复制路径；不是文件的行内代码照旧；链接写文字或域名', async () => {
    const text =
      '改了 `src/a.ts:12` 和 `pick()`，见 [文档](https://example.com/a)、https://example.org/b';
    const { copy, container } = renderItem(reply(text));
    await page.getByRole('button', { name: /a\.ts/u }).click();
    expect(copy).toHaveBeenCalledWith('src/a.ts:12');
    await expect.element(page.getByText('已复制')).toBeVisible();
    expect(container.querySelector('code')?.textContent).toBe('pick()');
    await expect.element(page.getByRole('link', { name: '文档' })).toBeVisible();
    await expect.element(page.getByRole('link', { name: 'example.org' })).toBeVisible();
  });

  test('表格：点表头排序，第三次回到原样', async () => {
    renderItem(reply(TABLE));
    const head = page.getByRole('button', { name: '改之前' });
    await head.click();
    expect(cellsOfColumn(0)).toEqual(['1 屏', '5 屏', '10 屏']);
    await head.click();
    expect(cellsOfColumn(0)).toEqual(['10 屏', '5 屏', '1 屏']);
    await head.click();
    expect(cellsOfColumn(0)).toEqual(['1 屏', '10 屏', '5 屏']);
  });

  test('有数字的表格能切成图，鼠标移上去看数值；没有数字的不给切', async () => {
    const { container } = renderItem(reply(TABLE));
    await page.getByRole('button', { name: '折线' }).click();
    expect(container.querySelectorAll('svg path')).toHaveLength(2);
    const plot = container.querySelector('svg[aria-hidden][height="216"]');
    if (plot === null) {
      throw new Error('没画出图');
    }
    await userEvent.hover(plot);
    await expect.element(page.getByText('41 ms')).toBeVisible();
    await page.getByRole('button', { name: '柱状' }).click();
    expect(container.querySelectorAll('svg path[d$="Z"]')).toHaveLength(6);

    renderItem(reply('| 甲 | 乙 |\n| - | - |\n| 一 | 二 |\n| 三 | 四 |'));
    expect(page.getByRole('button', { name: '柱状' }).elements()).toHaveLength(1);
  });

  // 页面上贴的是默认外观（深色）；浅色下的颜色由端到端在真实页面上查
  test('图的线和柱按列的先后取主题的图表色', async () => {
    const { container } = renderItem(reply(TABLE));
    await page.getByRole('button', { name: '折线' }).click();
    const lines = [...container.querySelectorAll('svg path')];
    expect(lines.map((line) => getComputedStyle(line).stroke)).toEqual([CHART_1, CHART_2]);
    await page.getByRole('button', { name: '柱状' }).click();
    const bars = [...container.querySelectorAll('svg path[d$="Z"]')];
    expect(new Set(bars.map((bar) => getComputedStyle(bar).fill))).toEqual(
      new Set([CHART_1, CHART_2]),
    );
  });

  test('Mermaid 画成图、能看源码；还在写的先是代码；画不出来给原因和源码', async () => {
    const source = 'flowchart LR\n  A[发出] --> B[建对话]';
    renderItem(reply(`\`\`\`mermaid\n${source}\n\`\`\``));
    const picture = page.getByRole('img', { name: '流程图' });
    await expect.element(picture, { timeout: 20_000 }).toBeVisible();
    await expect
      .element(picture)
      .toHaveAttribute('src', expect.stringMatching(/^data:image\/svg\+xml/u));
    await page.getByRole('button', { name: '源码' }).click();
    await expect.element(page.getByText('A[发出] --> B[建对话]')).toBeVisible();

    renderItem(reply(`\`\`\`mermaid\n${source}`), { isStreaming: true });
    await expect.element(page.getByText('mermaid', { exact: true })).toBeVisible();

    renderItem(reply('```mermaid\n这不是图\n```'));
    await expect.element(page.getByText('这张图画不出来')).toBeVisible();
    await expect.element(page.getByText('这不是图', { exact: true })).toBeVisible();
  });

  test('Mermaid 按现在的主题画；换成浅色就重画，颜色跟着换', async () => {
    renderItem(reply('```mermaid\nflowchart LR\n  A[发出] --> B[建对话]\n```'));
    const picture = page.getByRole('img', { name: '流程图' });
    await expect.element(picture, { timeout: 20_000 }).toBeVisible();
    const pictureText = () => decodeURIComponent(picture.element().getAttribute('src') ?? '');
    expect(pictureText()).toContain(DARK_NODE_FILL);

    setAppearance({ theme: LIGHT_THEME_ID });
    await expect.poll(pictureText, { timeout: 20_000 }).toContain(LIGHT_NODE_FILL);
    expect(pictureText()).not.toContain(DARK_NODE_FILL);
  });

  test('回复里写的本机图片先给出是哪个文件', async () => {
    const { copy } = renderItem(reply('![截图](out/shot.png)'));
    await page.getByRole('button', { name: /shot\.png/u }).click();
    expect(copy).toHaveBeenCalledWith('out/shot.png');
  });
});

describe('图片', () => {
  test('点一下放大；Esc 关掉、不往外传，焦点回到原来的图', async () => {
    show(<ZoomablePicture src={PIXEL} alt={CAT} className={undefined} fallback={null} />);
    let hasEscapeReachedOutside = false;
    const listener = (event: KeyboardEvent) => {
      hasEscapeReachedOutside ||= event.key === 'Escape';
    };
    document.addEventListener('keydown', listener);
    onTestFinished(() => document.removeEventListener('keydown', listener));

    const thumbnail = page.getByRole('button', { name: CAT });
    await thumbnail.click();
    await expect.element(page.getByRole('dialog', { name: CAT })).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
    await expect.element(thumbnail).toHaveFocus();
    expect(hasEscapeReachedOutside).toBe(false);
  });

  test('点空处也能关；取不到的显示替代的内容', async () => {
    show(<ZoomablePicture src={PIXEL} alt={CAT} className={undefined} fallback={null} />);
    await page.getByRole('button', { name: CAT }).click();
    await page.getByRole('button', { name: '关' }).click();
    await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();

    const fallback = <span>{MISSING}</span>;
    show(<ZoomablePicture src={BROKEN} alt={CAT} className={undefined} fallback={fallback} />);
    await expect.element(page.getByText(MISSING)).toBeVisible();
  });
});

describe('计划', () => {
  const PLAN = '先说明\n\n1. 加工具\n2. 改样式\n3. 补测试';

  // 照引擎给的真实形状：计划在工具参数里，没有 detail，按钮是英文的
  function showPlan() {
    return renderRequest({
      id: 'plan',
      provider: 'claude',
      name: 'ExitPlanMode',
      kind: 'plan',
      input: { plan: PLAN },
      actions: [
        { id: 'reject', label: 'Reject', behavior: 'deny', variant: 'danger', intent: 'dismiss' },
        {
          id: 'implement',
          label: 'Implement',
          behavior: 'allow',
          variant: 'primary',
          intent: 'implement',
        },
      ],
    });
  }

  test('勾掉一步、写一句意见：主按钮变成「按意见改」，意见整理成一段话带回去', async () => {
    const actions = showPlan();
    await expect.element(page.getByText('先说明')).toBeVisible();
    await page.getByRole('checkbox', { name: '要做第 1 步' }).click();
    await page.getByRole('button', { name: '给第 2 步写意见' }).click();
    await page.getByRole('textbox', { name: '给第 2 步写意见' }).fill('颜色别太亮');
    expect(page.getByRole('button', { name: '开始实施' }).elements()).toHaveLength(0);
    await page.getByRole('button', { name: '按意见改' }).click();
    expect(actions.deny).toHaveBeenCalledWith(
      '先别开始，按这些意见改计划：\n- 去掉这一步：1. 加工具\n- 2. 改样式——颜色别太亮',
    );
    expect(actions.approve).not.toHaveBeenCalled();
  });

  test('勾回来、意见删掉，又是「开始实施」', async () => {
    const actions = showPlan();
    const first = page.getByRole('checkbox', { name: '要做第 1 步' });
    await first.click();
    await expect.element(first).not.toBeChecked();
    await first.click();
    await page.getByRole('button', { name: '开始实施' }).click();
    expect(actions.approve).toHaveBeenCalledWith('implement');
    await page.getByRole('button', { name: '先不做' }).click();
    expect(actions.deny).toHaveBeenCalledWith();
  });
});

test('出错：写「这一轮没跑完」和原因，能复制', async () => {
  const { copy } = renderItem({ ...BASE, id: 'e', kind: 'error', data: { message: '529 太忙' } });
  await expect.element(page.getByText('这一轮没跑完')).toBeVisible();
  await page.getByRole('button', { name: '复制错误' }).click();
  expect(copy).toHaveBeenCalledWith('529 太忙');
});
