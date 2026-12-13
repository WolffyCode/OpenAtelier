// 系统的设置页签（需求 0048、0052、0117、0235；0269 从 apps/web 搬来）：测试页面上的真工作台，装正式的设置插件。「插件」页签的由
// K11 重写（需求 0251）
import { PLUGIN_API_LEVELS, RemoteError } from '@openatelier/sdk';
import { asUserGesture, createFakeAppUpdate } from '@openatelier/testkit/page';
import { act } from 'react';
import { describe, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import {
  searchBox,
  settingsLayer as card,
  settingsRegion as settingsPage,
  settingsNavItem as tabButton,
} from './page/settings-testing.tsx';
import {
  editShortcut,
  expectSettingsTip,
  isFlashing,
  openSettings,
  record,
  rowText,
  shortcutRow,
  startRecording,
} from './system-tabs-testing.ts';

const OPEN_SETTINGS = '打开设置，再按一次回来';

// 「关于」里写的是页面这一侧的级别
const PAGE_API = PLUGIN_API_LEVELS.page;
// 左栏：三组的组名和各自的页（需求 0270）；「外观」前面那个空的是收起展开子页「字体」的「›」（需求 0287）
const SETTINGS_TREE = [
  '系统',
  '通用',
  '',
  '外观',
  '快捷键',
  '关于',
  '组件',
  '主机',
  '概览',
  '界面插件',
];

// 系统组总览页上「关于」那一行、左栏「关于」后面的点（需求 0288）
const ABOUT_OVERVIEW_ROW = '[data-page-row="openatelier.settings/about"]';
const BREADCRUMB = '[aria-label="在设置里的位置"]';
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

function aboutDotTone(): string | null {
  const dot = tabButton('关于').element().querySelector('[data-badge-tone]');
  return dot?.getAttribute('data-badge-tone') ?? null;
}

describe('系统的设置页签（需求 0048）', () => {
  test('左栏三组：系统「通用」「外观」「快捷键」「关于」，组件空着，主机「概览」「界面插件」；「关于」写着版本、接口级别和许可证（需求 0288 从「通用」挪过来）', async () => {
    await openSettings({ appVersion: '1.2.0-release' });
    const nav = page.getByRole('navigation', { name: '设置的目录' });
    const tabs = nav.getByRole('button').elements();
    expect(tabs.map((tab) => tab.textContent)).toEqual(SETTINGS_TREE);
    await expect.element(nav.getByText('还没有组件的设置', { exact: false })).toBeVisible();
    expect(card('通用').getByText('版本', { exact: true }).elements()).toHaveLength(0);
    await userEvent.click(tabButton('关于'));
    await expect.element(card('关于').getByText('版本', { exact: true })).toBeVisible();
    expect(rowText('关于', '版本')).toBe('版本现在装着的是哪一版。1.2.0release拷贝版本信息');
    expect(rowText('关于', '插件接口')).toBe(
      `插件接口软件认第几级的插件接口。第 ${String(PAGE_API.level)} 级，还认第 ${String(PAGE_API.minLevel)} 级起的插件`,
    );
    expect(card('关于').getByText('构建', { exact: true }).elements()).toHaveLength(0);
    expect(rowText('关于', '许可证')).toBe('许可证开源，可以自由使用、修改和分发。Apache-2.0');
    await userEvent.click(tabButton('通用'));
    // 配置项名平时不写出来，悬停那一行出「{ }」点了拷贝（需求 0287）
    expect(rowText('通用', '语言')).not.toContain('general.language');
    await expect
      .element(card('通用').getByRole('button', { name: '配置项 general.language，点一下拷贝' }))
      .toBeInTheDocument();
  });

  test('软件更新该提醒时（需求 0288）：左栏「关于」后面蓝点、系统组总览页那一行写有新版本；要看一眼时黄点；不提醒时都没有', async () => {
    const fake = createFakeAppUpdate({ hasActions: false });
    await openSettings({ appUpdate: fake.entry });
    const nav = page.getByRole('navigation', { name: '设置的目录' });
    await userEvent.click(nav.getByRole('button', { name: '系统', exact: true }));
    await expect.element(page.getByText('软件本身的设置', { exact: false })).toBeVisible();
    const aboutRow = page.elementLocator(aboutOverviewRow());
    expect(aboutDotTone()).toBeNull();
    expect(aboutRow.element().textContent).toBe('关于');

    act(() => {
      fake.show({ phase: 'available', current: '1.2.0-release', release: NEW_RELEASE });
    });
    expect(aboutDotTone()).toBe('info');
    await expect.element(aboutRow).toHaveTextContent('关于有新版本 1.2.1-release');
    // 读屏念得到点（0288 一审 S6）
    await expect
      .element(tabButton('关于').getByRole('img', { name: '有新版本 1.2.1-release' }))
      .toBeInTheDocument();

    act(() => {
      fake.show({ phase: 'failed', current: '1.2.0-release', problem: '网络断了' });
    });
    expect(aboutDotTone()).toBe('warning');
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

  test('外壳的表列出 0198 补的键：重开、关整张卡、切页签、切画布', async () => {
    await openSettings();
    await userEvent.click(tabButton('快捷键'));
    await userEvent.click(card('快捷键').getByRole('button', { name: '外壳', exact: true }));
    await expect.element(shortcutRow('外壳', '重新打开刚关的页签或卡')).toHaveTextContent('⇧⌘T');
    await expect.element(shortcutRow('外壳', '关掉整张卡')).toHaveTextContent('⇧⌘W');
    await expect.element(shortcutRow('外壳', '下一个页签')).toHaveTextContent('⌃⇥');
    await expect.element(shortcutRow('外壳', '上一个页签')).toHaveTextContent('⌃⇧⇥');
    await expect.element(shortcutRow('外壳', '切到第 1 张画布')).toHaveTextContent('⌘1');
    await expect.element(shortcutRow('外壳', '切到第 8 张画布')).toHaveTextContent('⌘8');
    await expect.element(shortcutRow('外壳', '切到最后一张画布')).toHaveTextContent('⌘9');
  });

  test('按键搜：⌘W、cmd w 都搜到「关页签」（⇧⌘W 的「关掉整张卡」带着 ⌘W，排在后面），↩ 开到外壳的表、那一条露出来（需求 0081）', async () => {
    await openSettings();
    await userEvent.fill(searchBox, 'cmd w');
    const hits = page.getByRole('region', { name: '搜索结果' }).getByRole('button');
    await expect
      .poll(() => hits.elements().map((hit) => hit.textContent))
      .toEqual([expect.stringContaining('关页签'), expect.stringContaining('关掉整张卡')]);
    await userEvent.fill(searchBox, '⌘W');
    await expect.element(hits.first()).toMatchTextContent(/^关页签/);
    await userEvent.keyboard('{Enter}');
    await expect.element(shortcutRow('外壳', '关页签')).toBeInViewport();
    await expect.element(shortcutRow('外壳', '关页签')).toHaveTextContent('⌘W');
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

    // 搜索：path 走到一处的表，target 是 { owner }，提示是 { row }
    await userEvent.fill(searchBox, '⌘W');
    await expect
      .element(page.getByRole('region', { name: '搜索结果' }).getByText('快捷键 › 外壳').first())
      .toBeVisible();
    await userEvent.keyboard('{Enter}');
    await expect.poll(() => isFlashing(shortcutRow('外壳', '关页签').element())).toBe(true);

    // 别的插件经设置入口打开到一处，target 多带了字段：组件宿主按 params 规范化掉，reveal 收到的只有 { owner }
    await settings.page.open('openatelier.settings/shortcuts', {
      path: [
        {
          kind: 'openatelier.settings/shortcut-group',
          target: { owner: 'shell', extra: true },
        },
      ],
      hints: { row: 'shell:closeTab' },
    });
    await expect.poll(() => isFlashing(shortcutRow('外壳', '关页签').element())).toBe(true);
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

describe('改快捷键（需求 0052）', () => {
  test('加一个键：马上管用，清单上的字、蓝点跟着变；录的时候按什么都不触发原来的事', async () => {
    await openSettings();
    const editor = await editShortcut('外壳', OPEN_SETTINGS);
    // ⌘, 本来是离开设置：录的时候只是录，它已经是这一条的，什么都不变
    await record(editor, '{Meta>},{/Meta}');
    await expect.element(editor.getByRole('button', { name: '再加一个键' })).toBeVisible();
    await record(editor, '{Meta>}j{/Meta}');
    await expect.element(editor.getByRole('button', { name: '去掉 ⌘J' })).toBeVisible();
    await expect.element(shortcutRow('外壳', OPEN_SETTINGS)).toMatchTextContent('⌘,⌘J');
    await expect.element(card('外壳').getByText('改过 · 原来 ⌘,')).toBeVisible();
    // 回上一层看速查：改过的那一条标了蓝点（需求 0270：一次一层，速查在上一层，整层宽，各处并排）
    await userEvent.click(page.getByRole('button', { name: '回到「快捷键」（Esc 或 ⌘[）' }));
    await expect.element(card('快捷键').getByRole('img', { name: '改过' })).toBeVisible();

    await userEvent.keyboard('{Meta>}j{/Meta}');
    await expect.element(settingsPage).not.toBeInTheDocument();
    await userEvent.keyboard('{Meta>}j{/Meta}');
    await expect.element(settingsPage).toBeVisible();
  });

  test('去掉一个键：按了不管用，按钮提示上的字跟着没了；恢复默认又回来', async () => {
    await openSettings();
    const editor = await editShortcut('外壳', OPEN_SETTINGS);
    await expectSettingsTip('设置 ⌘,');
    await userEvent.click(editor.getByRole('button', { name: '去掉 ⌘,' }));
    await expect.element(shortcutRow('外壳', OPEN_SETTINGS)).toMatchTextContent('不用');
    await expectSettingsTip('设置');
    await userEvent.keyboard('{Meta>},{/Meta}');
    await expect.element(settingsPage).toBeVisible();
    await userEvent.click(editor.getByRole('button', { name: '恢复默认 ⌘,' }));
    await expectSettingsTip('设置 ⌘,');
    await expect.element(editor.getByRole('button', { name: /恢复默认/ })).not.toBeInTheDocument();
  });

  test('同一处有人用：先问；Esc 只收掉这句话，换过来是两条一起改', async () => {
    await openSettings();
    const editor = await editShortcut('外壳', '下一张卡');
    await record(editor, '{Meta>}d{/Meta}');
    const question = editor.getByRole('alert');
    await expect.element(question).toMatchTextContent('⌘D 已经是「在右边插一张卡」');
    await userEvent.keyboard('{Escape}');
    await expect.element(question).not.toBeInTheDocument();
    await expect.element(editor).toBeVisible();

    await record(editor, '{Meta>}d{/Meta}');
    await userEvent.click(question.getByRole('button', { name: '换过来' }));
    await expect.element(shortcutRow('外壳', '下一张卡')).toMatchTextContent('⌘]⌘D');
    await expect.element(shortcutRow('外壳', '在右边插一张卡')).toMatchTextContent('不用');
  });

  test('不能用的说原因；Esc、点别处都是不录了', async () => {
    const { testPage } = await openSettings();
    const editor = await editShortcut('外壳', '下一张卡');
    await record(editor, 'j');
    await expect.element(editor.getByRole('alert')).toMatchTextContent('要带 ⌘、⌃ 或 ⌥');
    await record(editor, '{ArrowDown}');
    await expect
      .element(editor.getByRole('alert'))
      .toMatchTextContent('↓ 是列表和输入框自己要用的');
    await record(editor, '{Escape}');
    await expect.element(editor.getByRole('button', { name: '再加一个键' })).toBeVisible();
    await startRecording(editor);
    await userEvent.click(card('外壳').getByRole('heading', { level: 3 }));
    await expect.element(editor.getByRole('button', { name: '再加一个键' })).toBeVisible();
    expect(testPage.config.updates).toEqual([]);
  });
});
