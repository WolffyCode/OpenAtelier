// 系统的设置页签（需求 0048、0052、0117、0235；0269 从 apps/web 搬来）：测试页面上的真工作台，装正式的设置插件。「插件」页签的由
// K11 重写（需求 0251）
import { RemoteError } from '@openatelier/sdk';
import { asUserGesture, createFakeAppUpdate } from '@openatelier/testkit/page';
import { act } from 'react';
import { describe, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import {
  searchBox,
  settingsLayer as card,
  settingsNavItem as tabButton,
} from './page/settings-testing.tsx';
import { isFlashing, openSettings, rowText, shortcutKeys } from './system-tabs-testing.ts';

// 左栏：组件组没有页不画；「外观」写了 hasSubpagesInNav，前面那个空的是收起展开子页「字体」的「›」（需求 0303）
const SETTINGS_TREE = [
  '系统',
  '通用',
  '',
  '外观',
  '快捷键',
  '关于',
  '主机 · Test Mac',
  '概览',
  '界面插件',
];

// 系统组总览页上「关于」那一行、左栏「关于」后面的点（需求 0288）
const ABOUT_OVERVIEW_ROW = '[data-row-id="openatelier.settings/about"]';
const BREADCRUMB = '[aria-label="在设置里的位置"]';
// 同一行上的东西，竖着的中线最多差这么多
const ALIGN_SLACK_PX = 4;
const NEW_RELEASE = {
  version: '1.2.1-release',
  size: 1,
  publishedAt: '2026-12-12T08:00:00Z',
  changes: [],
  canvasFormat: 1,
};

function aboutOverviewRow(): Element {
  const row = document.querySelector(ABOUT_OVERVIEW_ROW);
  if (row === null) {
    throw new Error('总览页上没有「关于」那一行');
  }
  return row;
}

/** 左栏这一页后面那个点的颜色；没有点是 `null`。 */
function dotToneOf(title: string): string | null {
  const dot = tabButton(title).element().querySelector('[data-badge-tone]');
  return dot?.getAttribute('data-badge-tone') ?? null;
}

describe('系统的设置页签（需求 0048）', () => {
  test('左栏：系统「通用」「外观」「快捷键」「关于」，组件组空着不画，主机「概览」「界面插件」；「关于」写着版本、接口级别和许可证（需求 0288 从「通用」挪过来）', async () => {
    await openSettings({ appVersion: '1.2.0-release' });
    const nav = page.getByRole('navigation', { name: '设置的目录' });
    const tabs = nav.getByRole('button').elements();
    expect(tabs.map((tab) => tab.textContent)).toEqual(SETTINGS_TREE);
    expect(nav.getByRole('region', { name: '组件' }).elements()).toHaveLength(0);
    expect(card('通用').getByText('版本', { exact: true }).elements()).toHaveLength(0);
    await userEvent.click(tabButton('关于'));
    await expect.element(card('关于').getByText('版本', { exact: true })).toBeVisible();
    expect(rowText('关于', '版本')).toBe('版本现在装着的是哪一版。1.2.0release拷贝版本信息');
    // 「插件接口」那一行删了（需求 0303），级别只在拷出去的版本信息里
    expect(card('关于').getByText('插件接口', { exact: true }).elements()).toHaveLength(0);
    expect(card('关于').getByText('构建', { exact: true }).elements()).toHaveLength(0);
    expect(rowText('关于', '许可证')).toBe('许可证开源，可以自由使用、修改和分发。Apache-2.0');
    await userEvent.click(tabButton('通用'));
    // 配置项名平时不写出来，也没有「{ }」按钮（0304：只在右键菜单里拷）
    expect(rowText('通用', '语言')).not.toContain('general.language');
    await expect
      .element(card('通用').getByRole('button', { name: /^配置项 / }))
      .not.toBeInTheDocument();
  });

  test('软件更新该提醒时（需求 0288）：左栏「关于」后面蓝点、系统组总览页那一行写有新版本；要看一眼时黄点；不提醒时都没有', async () => {
    const fake = createFakeAppUpdate({ hasActions: false });
    await openSettings({ appUpdate: fake.entry });
    const nav = page.getByRole('navigation', { name: '设置的目录' });
    await userEvent.click(nav.getByRole('button', { name: '系统', exact: true }));
    await expect.element(page.getByText('软件本身的设置', { exact: false })).toBeVisible();
    const aboutRow = page.elementLocator(aboutOverviewRow());
    expect(dotToneOf('关于')).toBeNull();
    expect(aboutRow.element().textContent).toBe('关于');

    act(() => {
      fake.show({ phase: 'available', current: '1.2.0-release', release: NEW_RELEASE });
    });
    expect(dotToneOf('关于')).toBe('info');
    await expect.element(aboutRow).toHaveTextContent('关于有新版本 1.2.1-release');
    // 读屏念得到点（0288 一审 S6）
    await expect
      .element(tabButton('关于').getByRole('img', { name: '有新版本 1.2.1-release' }))
      .toBeInTheDocument();

    act(() => {
      fake.show({ phase: 'failed', current: '1.2.0-release', problem: '网络断了' });
    });
    expect(dotToneOf('关于')).toBe('warning');
    await expect.element(aboutRow).toHaveTextContent('关于要看一眼');
  });

  test('点了「重启并安装」等回话时换到别的页，主进程拒了：那一页不动，回「关于」最上面写原因（0288 一审 M1）', async () => {
    const fake = createFakeAppUpdate();
    const refusal = Promise.withResolvers<{ reason: string }>();
    fake.actions.install.mockImplementation(() => refusal.promise);
    await openSettings({ appUpdate: fake.entry });
    act(() => {
      fake.show({ phase: 'ready', current: '1.2.0-release', release: NEW_RELEASE });
    });
    await userEvent.click(tabButton('关于'));
    await userEvent.click(card('关于').getByRole('button', { name: '重启并安装', exact: true }));
    const confirm = page.getByRole('button', { name: '重启并安装', exact: true });
    await expect.element(confirm).toBeVisible();
    // 目录条写「重启并安装 x」（0288 一审 S3）
    await expect
      .poll(() => document.querySelector(BREADCRUMB)?.textContent)
      .toContain('关于重启并安装 1.2.1-release');
    await asUserGesture(() => userEvent.click(confirm));
    await expect.element(page.getByText('正在准备安装…', { exact: true })).toBeVisible();

    await userEvent.click(tabButton('快捷键'));
    await expect.element(card('快捷键')).toBeVisible();
    await act(async () => {
      refusal.resolve({ reason: '另一个窗口在装' });
      await refusal.promise;
    });
    await expect.element(card('快捷键')).toBeVisible();
    expect(tabButton('快捷键').element().getAttribute('aria-current')).toBe('page');

    await userEvent.click(tabButton('关于'));
    await expect
      .element(card('关于').getByText('没能重启并安装：另一个窗口在装', { exact: true }))
      .toBeVisible();
  });

  test('本机构建写完整版本号：三段、通道、提交号（需求 0106）', async () => {
    await openSettings({ appVersion: '0.0.0-alpha+1a2b3c4d' });
    await userEvent.click(tabButton('关于'));
    await expect.element(card('关于').getByText('版本', { exact: true })).toBeVisible();
    expect(rowText('关于', '版本')).toBe('版本现在装着的是哪一版。0.0.0alpha拷贝版本信息');
    expect(rowText('关于', '构建')).toBe('构建这一版是从哪个提交构建的。1a2b3c4d');
  });
});

// 一个框四边的线宽：上、右、下、左
function borderWidthsOf(frame: Element): string[] {
  const style = getComputedStyle(frame);
  return [
    style.borderTopWidth,
    style.borderRightWidth,
    style.borderBottomWidth,
    style.borderLeftWidth,
  ];
}

// 一组的总览页
function overviewOf(group: string): Element {
  const overview = document.querySelector(`[data-settings-overview="${group}"]`);
  if (overview === null) {
    throw new Error(`没有「${group}」组的总览页`);
  }
  return overview;
}

// 一个元素竖着的中线
function middleOf(element: Element): number {
  const box = element.getBoundingClientRect();
  return box.top + box.height / 2;
}

describe('组的总览页（需求 0297）', () => {
  test('一页一行：图标、名字、右边的「›」在同一行上，排成设置零件的一行', async () => {
    await openSettings();
    const nav = page.getByRole('navigation', { name: '设置的目录' });
    await userEvent.click(nav.getByRole('button', { name: '系统', exact: true }));
    await expect.element(page.getByText('软件本身的设置', { exact: false })).toBeVisible();
    const overview = page.elementLocator(overviewOf('system'));
    const row = overview.getByRole('button', { name: /^通用/ });
    await expect.element(row).toBeVisible();
    const icons = [...row.element().querySelectorAll('svg')];
    const title = row.getByText('通用', { exact: true }).element();
    const [lead, chevron] = [icons.at(0), icons.at(-1)];
    expect(icons.length).toBeGreaterThanOrEqual(2);
    if (lead === undefined || chevron === undefined) {
      throw new Error('这一行没有图标或「›」');
    }
    const line = middleOf(title);
    expect(Math.abs(middleOf(lead) - line)).toBeLessThan(ALIGN_SLACK_PX);
    expect(Math.abs(middleOf(chevron) - line)).toBeLessThan(ALIGN_SLACK_PX);
    expect(lead.getBoundingClientRect().right).toBeLessThan(title.getBoundingClientRect().left);
    expect(title.getBoundingClientRect().right).toBeLessThan(chevron.getBoundingClientRect().left);
    expect(row.element().closest('section')).not.toBeNull();
  });
});

describe('设置的一层（0287 一审 S5）', () => {
  test('不画卡框：内容和子页那一组之间没有贴边的横线；子页那几行放在设置零件的一小节里', async () => {
    await openSettings();
    await userEvent.click(tabButton('外观'));
    const layer = card('外观');
    await expect.element(layer.getByRole('button', { name: /^字体/ })).toBeVisible();
    const frames = [...layer.element().querySelectorAll('[data-card-inner]')];
    expect(frames.length).toBeGreaterThan(0);
    // 四边都去掉（0292 复审：只核上边，样式只去上边框也会过）
    expect(frames.map(borderWidthsOf)).toEqual(frames.map(() => ['0px', '0px', '0px', '0px']));
    const fontRow = layer.getByRole('button', { name: /^字体/ }).element();
    expect(fontRow.closest('section')).not.toBeNull();
  });
});

describe('一个插件都没有（需求 0235）', () => {
  test('设置照样打得开：左栏照旧三组，系统组四页和主机「概览」点开都有内容（「界面插件」的在端到端 tests/e2e/settings/plugins-tab.spec.ts）', async () => {
    await openSettings();
    const nav = page.getByRole('navigation', { name: '设置的目录' });
    expect(
      nav
        .getByRole('button')
        .elements()
        .map((tab) => tab.textContent),
    ).toEqual(SETTINGS_TREE);
    const firstCards = [
      ['通用', '通用'],
      ['外观', '外观'],
      ['快捷键', '快捷键'],
      ['关于', '关于'],
      ['概览', '概览'],
    ] as const;
    for (const [tab, firstCard] of firstCards) {
      await userEvent.click(tabButton(tab));
      await expect.element(card(firstCard)).toBeVisible();
      expect(card(firstCard).element().textContent).not.toBe('');
    }
  });
});

describe('外壳交给 reveal 的入参，严格的 schema 都收（需求 0117）', () => {
  test('搜索跳到一行、别处带多余字段打开到一处：没记下一条错误（reveal 一次都没被拒），带了行的那一行亮了', async () => {
    const { testPage, settings } = await openSettings();
    // 搜索：path 是空的，提示交给起始那张卡，target 是起始卡的 {}
    await userEvent.fill(searchBox, '许可证');
    await expect
      .element(page.getByRole('region', { name: '搜索结果' }).getByText('许可证', { exact: true }))
      .toBeVisible();
    await userEvent.keyboard('{Enter}');
    await expect
      .poll(() => isFlashing(card('关于').getByText('许可证', { exact: true }).element()))
      .toBe(true);

    // 搜索：快捷键只有一层（需求 0292），path 是空的，提示是 { row }
    await userEvent.fill(searchBox, '⌘W');
    await expect
      .element(page.getByRole('region', { name: '搜索结果' }).getByText('快捷键 › 外壳').first())
      .toBeVisible();
    await userEvent.keyboard('{Enter}');
    await expect.poll(() => isFlashing(shortcutKeys('关页签').element())).toBe(true);

    // 别的插件经设置入口打开到快捷键，提示多带了字段：照样认出要亮的那一行
    await settings.page.open('openatelier.settings/shortcuts', {
      hints: { row: 'shell:newTab', extra: true },
    });
    await expect.poll(() => isFlashing(shortcutKeys('新页签').element())).toBe(true);
    expect(testPage.errors()).toEqual([]);
  });
});

describe('「通用」（需求 0052）', () => {
  test('换语言：整个界面马上换过来；选回跟随系统又是中文', async () => {
    const { testPage } = await openSettings();
    await userEvent.click(card('通用').getByRole('button', { name: /^语言/ }));
    await userEvent.click(page.getByRole('menuitemcheckbox', { name: 'English' }));
    const englishPage = page.getByRole('region', { name: 'Settings' });
    const general = englishPage.getByRole('group', { name: 'General', exact: true });
    await expect.element(general.getByText('Open with')).toBeVisible();
    await expect.element(page.getByRole('textbox', { name: 'Search settings' })).toBeVisible();
    expect(testPage.config.updates).toHaveLength(1);
    await userEvent.click(general.getByRole('button', { name: /^Language/ }));
    await userEvent.click(page.getByRole('menuitemcheckbox', { name: 'Same as system' }));
    await expect.element(card('通用').getByText('打开时显示')).toBeVisible();
  });

  test('配置文件有写错的：顶上写着哪个文件、第几行、现在按什么算；改好了就没了', async () => {
    const { testPage } = await openSettings();
    testPage.config.setProblems('general', [
      {
        kind: 'invalid',
        file: '/data/config/general.json',
        path: ['language'],
        position: { line: 2, column: 15 },
      },
    ]);
    const notice = card('通用').getByRole('alert');
    await expect.element(notice).toMatchTextContent('/data/config/general.json');
    await expect.element(notice).toMatchTextContent('第 2 行的 language 写得不对，当没写。');
    testPage.config.setProblems('general', []);
    await expect.element(notice).not.toBeInTheDocument();
  });

  test('没连上后台：值不变，说一句为什么', async () => {
    const { testPage } = await openSettings();
    testPage.config.failNextUpdate(new RemoteError({ code: 'UNAVAILABLE', message: '没连上' }));
    await userEvent.click(card('通用').getByRole('button', { name: /^语言/ }));
    await userEvent.click(page.getByRole('menuitemcheckbox', { name: 'English' }));
    await expect
      .element(card('通用').getByRole('alert'))
      .toMatchTextContent('没连上后台，没改成。');
    await expect
      .element(card('通用').getByRole('button', { name: /^语言/ }))
      .toMatchTextContent('跟随系统');
  });
});

test('「通用」改过一项：那一行有「恢复默认」，页上没有「全部恢复默认」（0304 维护者试用时定）', async () => {
  const { testPage } = await openSettings();
  act(() => {
    testPage.config.write('general', { startup: 'first-canvas' });
  });
  await expect.poll(() => dotToneOf('通用')).toBe('info');
  await expect
    .element(card('通用').getByRole('button', { name: '恢复默认', exact: true }))
    .toBeVisible();
  await expect
    .element(card('通用').getByRole('button', { name: '全部恢复默认' }))
    .not.toBeInTheDocument();
});

describe('补上设置稿里漏做的（需求 0300）', () => {
  const results = page.getByRole('region', { name: '搜索结果' });

  test('左栏「通用」「快捷键」改过设置时后面一个蓝点，改回默认就没了', async () => {
    const { testPage } = await openSettings();
    expect(dotToneOf('通用')).toBeNull();
    expect(dotToneOf('快捷键')).toBeNull();
    act(() => {
      testPage.config.write('general', { startup: 'first-canvas' });
    });
    await expect.poll(() => dotToneOf('通用')).toBe('info');
    act(() => {
      testPage.config.write('general', {});
    });
    act(() => {
      testPage.config.write('keybindings', { overrides: { mac: { 'shell:openSettings': [] } } });
    });
    await expect.poll(() => dotToneOf('快捷键')).toBe('info');
    expect(dotToneOf('通用')).toBeNull();
  });

  test('搜候选字体：开到「外观 › 字体 › 界面字体」那一层，那一个亮一下', async () => {
    await openSettings();
    await userEvent.fill(searchBox, '苹方');
    const hit = results.getByRole('button', { name: /^PingFang SC 苹方/ });
    await expect.element(hit).toBeVisible();
    // 命中的「苹方」跟前面的「PingFang SC」在同一行（原来拆成两行）
    const mark = hit.element().querySelector('mark');
    const before = mark?.previousElementSibling;
    expect(mark?.getBoundingClientRect().top).toBe(before?.getBoundingClientRect().top);
    await userEvent.keyboard('{Enter}');
    await expect.element(card('界面字体')).toBeVisible();
    const choice = card('界面字体').element().querySelector('[data-font-choice="PingFang SC"]');
    await expect.poll(() => choice?.getAnimations().length ?? 0).toBeGreaterThan(0);
  });

  test('搜主题的选项、「主机 › 概览」的行：都搜得到，点了开到那一页、那一行亮一下', async () => {
    const { settings } = await openSettings();
    await userEvent.fill(searchBox, '浅色');
    await expect.element(results.getByRole('button', { name: /^浅色.*暂时停用/ })).toBeVisible();
    await userEvent.fill(searchBox, '数据目录');
    await expect.element(results.getByRole('button', { name: /^数据目录/ })).toBeVisible();
    await userEvent.keyboard('{Enter}');
    await expect
      .poll(() => isFlashing(card('概览').getByText('数据目录', { exact: true }).element()))
      .toBe(true);
    // 版本那一行也能露出来（一审 S2）
    await settings.page.open('openatelier.settings/host-overview', { hints: { row: 'version' } });
    await expect
      .poll(() =>
        isFlashing(
          card('概览')
            .getByText(/^版本 /u)
            .element(),
        ),
      )
      .toBe(true);
  });

  test('组件组空着时总览页上「去「主机 › 界面插件」看装了什么」是个按钮，点了开到「界面插件」', async () => {
    const { settings } = await openSettings();
    // 组件组空着时左栏不画它（需求 0301）：只有正看着的组件页被撤掉、退回这一组的总览页时才到这里
    act(() => settings.page.openOverview('components'));
    await userEvent.click(page.getByRole('button', { name: '去「主机 › 界面插件」看装了什么' }));
    await expect.element(card('界面插件')).toBeVisible();
  });
});
