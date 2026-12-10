import { createClientAppInfo } from '@openatelier/client-core';
import * as filePicker from '@openatelier/plugin-file-picker';
import filePickerManifest from '@openatelier/plugin-file-picker/plugin.json' with { type: 'json' };
import { hostIdSchema, RemoteError, SHELL_SHORTCUTS } from '@openatelier/sdk';
import { createFakeFileService } from '@openatelier/testkit';
import { pluginDetailStep, SYSTEM_SETTINGS_TABS } from '@openatelier/workbench';
import { describe, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { renderWithPlugins } from './workbench-testing.tsx';

const HOST_ID = hostIdSchema.parse('host-test');
const PICKER = '文件选择器';
const OPEN_SETTINGS = '打开设置，再按一次回来';
const settingsPage = page.getByRole('region', { name: '设置' });
const searchBox = page.getByRole('textbox', { name: '搜索设置' });

function card(title: string) {
  return settingsPage.getByRole('group', { name: title, exact: true });
}

function tabButton(title: string) {
  return page
    .getByRole('navigation', { name: '设置页签' })
    .getByRole('button', { name: new RegExp(`^${title}`) });
}

const SETTINGS_ROW = '[data-settings-row]';

/** 里面这个元素所在的那一行设置（或表里的一行）。 */
function settingsRowAround(inside: Element): Element | null {
  return inside.closest(SETTINGS_ROW);
}

/** 一行设置的整行文字，按行名找。 */
function rowText(cardTitle: string, rowTitle: string): string | null | undefined {
  return settingsRowAround(card(cardTitle).getByText(rowTitle, { exact: true }).element())
    ?.textContent;
}

/** 「快捷键」里一处的表上，一条的键那一格（点它展开改键），按名字找。 */
function shortcutRow(cardTitle: string, title: string) {
  return card(cardTitle).getByRole('button', { name: `改「${title}」的键` });
}

/** 从速查点开一处的表，在表里展开改一条（需求 0081）；改键就在这一处的卡里。 */
async function editShortcut(owner: string, title: string) {
  await userEvent.click(tabButton('快捷键'));
  await userEvent.click(card('快捷键').getByRole('button', { name: new RegExp(`^${owner}`) }));
  await userEvent.click(shortcutRow(owner, title));
  const editor = card(owner).getByRole('group', { name: `改「${title}」的键` });
  await expect.element(editor).toBeVisible();
  return editor;
}

async function startRecording(editor: ReturnType<typeof card>): Promise<void> {
  await userEvent.click(editor.getByRole('button', { name: /再加一个键|设一个键/ }));
  await expect.element(editor.getByText('按下想用的键，Esc 取消')).toBeVisible();
}

async function record(editor: ReturnType<typeof card>, keys: string): Promise<void> {
  await startRecording(editor);
  await userEvent.keyboard(keys);
}

/** 浮岛上的齿轮（需求 0196）悬停提示写着什么。 */
async function expectSettingsTip(tip: string): Promise<void> {
  const gear = page.getByRole('toolbar', { name: '浮岛' }).getByRole('button', { name: '设置' });
  await expect.element(gear).toHaveAttribute('title', tip);
}

/** 起工作台（系统的设置页签在壳子里）、经加载器装上文件选择器，打开设置。 */
async function openSettings(appVersion = '1.2.0-release') {
  const rendered = await renderWithPlugins({
    services: (root) =>
      root.provide(
        'fs',
        createFakeFileService({ hostId: HOST_ID, home: '/data/tester', entries: {} }).proxy,
      ),
    plugins: [{ manifest: filePickerManifest, module: filePicker, role: 'builtin' }],
    app: createClientAppInfo({ version: appVersion, keyboardPlatform: 'mac' }),
  });
  await userEvent.keyboard('{Meta>},{/Meta}');
  await expect.element(settingsPage).toBeVisible();
  return rendered;
}

describe('系统的设置页签（需求 0048）', () => {
  test('系统组是「通用」「外观」「快捷键」「插件」，「组件」暂时为空；「通用」的「关于」写着版本、接口级别和许可证', async () => {
    await openSettings();
    const nav = page.getByRole('navigation', { name: '设置页签' });
    const tabs = nav.getByRole('button').elements();
    expect(tabs.map((tab) => tab.textContent)).toEqual(['通用', '外观', '快捷键', '插件']);
    await expect.element(nav.getByText('暂时为空')).toBeVisible();
    await expect.element(card('通用').getByText('版本')).toBeVisible();
    expect(rowText('通用', '版本')).toBe('版本现在装着的是哪一版。1.2.0release');
    expect(rowText('通用', '插件接口')).toBe('插件接口软件认第几级的插件接口。第 1 级');
    expect(card('通用').getByText('构建', { exact: true }).elements()).toHaveLength(0);
    expect(rowText('通用', '许可证')).toBe('许可证开源，可以自由使用、修改和分发。Apache-2.0');
    expect(rowText('通用', '语言')).toContain('general.language');
  });

  test('本机构建写完整版本号：三段、通道、提交号（需求 0106）', async () => {
    await openSettings('0.0.0-alpha+1a2b3c4d');
    expect(rowText('通用', '版本')).toBe('版本现在装着的是哪一版。0.0.0alpha');
    expect(rowText('通用', '构建')).toBe('构建这一版是从哪个提交构建的。1a2b3c4d');
  });

  test('「快捷键」一打开是速查：各处一块、最多 6 条，写着 Mac 的键；点一处往右开它的表，速查缩成列表（需求 0081）', async () => {
    await openSettings();
    await userEvent.click(tabButton('快捷键'));
    const shellBlock = card('快捷键').getByRole('region', { name: '外壳' });
    await expect.element(shellBlock.getByText('在哪都有效')).toBeVisible();
    await expect
      .element(shellBlock.getByRole('button', { name: /^在右边插一张卡/ }))
      .toHaveTextContent('在右边插一张卡⌘D');
    const hiddenCount = Object.keys(SHELL_SHORTCUTS).length - 6;
    await expect.element(shellBlock.getByText(`还有 ${hiddenCount} 条`)).toBeVisible();
    await expect.element(card('快捷键').getByRole('region', { name: PICKER })).toBeVisible();

    await userEvent.click(card('快捷键').getByRole('button', { name: PICKER, exact: true }));
    await expect.element(card(PICKER).getByRole('table', { name: PICKER })).toBeVisible();
    await expect.element(shortcutRow(PICKER, '显示隐藏文件')).toHaveTextContent('⇧⌘.');
    await expect.element(card(PICKER).getByText(`「${PICKER}」开着时有效`).first()).toBeVisible();
    const owners = card('快捷键').getByRole('button');
    await expect
      .poll(() => owners.elements().map((owner) => owner.textContent))
      .toEqual(['外壳', PICKER]);
    await expect.element(owners.nth(1)).toHaveAttribute('aria-current', 'true');

    await userEvent.click(owners.nth(0));
    await expect.element(shortcutRow('外壳', '全屏')).toHaveTextContent('⌘↩⌃⌘F');
    await expect.element(card(PICKER)).not.toBeInTheDocument();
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
    const hits = card('搜索结果').getByRole('button');
    await expect
      .poll(() => hits.elements().map((hit) => hit.textContent))
      .toEqual([expect.stringContaining('关页签'), expect.stringContaining('关掉整张卡')]);
    await userEvent.fill(searchBox, '⌘W');
    await expect.element(hits.first()).toHaveTextContent('关页签');
    await userEvent.keyboard('{Enter}');
    await expect.element(shortcutRow('外壳', '关页签')).toBeInViewport();
    await expect.element(shortcutRow('外壳', '关页签')).toHaveTextContent('⌘W');
  });

  test('别的插件能打开设置到某一处', async () => {
    const { root } = await openSettings();
    await userEvent.keyboard('{Escape}');
    await expect.element(settingsPage).not.toBeInTheDocument();
    await root.settings.open('openatelier.settings/shortcuts-tab', {
      path: [
        {
          kind: 'openatelier.settings/shortcut-group',
          target: { owner: 'openatelier.file-picker/picker' },
        },
      ],
    });
    await expect.element(card(PICKER)).toBeVisible();
    await expect.element(tabButton('快捷键')).toHaveAttribute('aria-current', 'true');
  });

  test('壳子从外面打开设置：停在「插件」页签，再往右开到某个插件的详情（需求 0235）', async () => {
    const { runtime } = await openSettings();
    await userEvent.keyboard('{Escape}');
    await expect.element(settingsPage).not.toBeInTheDocument();
    await runtime.settings.open(SYSTEM_SETTINGS_TABS.plugins, {
      path: [pluginDetailStep('openatelier.file-picker')],
    });
    await expect.element(tabButton('插件')).toHaveAttribute('aria-current', 'true');
    await expect.element(card('已安装')).toBeVisible();
    await expect.element(card(PICKER).getByText('openatelier.file-picker')).toBeVisible();
  });

  test('插件弹层盖在设置上：Esc、⌘, 先归它，关掉以后设置还在', async () => {
    const { root } = await openSettings();
    const pending = root.filePicker.pick({
      hostId: HOST_ID,
      mode: 'directory',
      title: '选目录',
      confirmLabel: '选',
    });
    const dialog = page.getByRole('dialog', { name: '选目录' });
    await expect.element(dialog).toBeVisible();
    await userEvent.keyboard('{Meta>},{/Meta}');
    await expect.element(settingsPage).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await expect(pending).resolves.toBeNull();
    await expect.element(dialog).not.toBeInTheDocument();
    await expect.element(settingsPage).toBeVisible();
  });
});

/**
 * 记下的 error 级日志。外壳把 reveal 的错吞掉、只记日志（`revealIn`），被拒了界面上看不出来；不按外壳的文案挑，
 * 这条流程里正常时一条 error 都没有。
 */
function errorLogs(root: Awaited<ReturnType<typeof openSettings>>['root']): readonly string[] {
  return root.logger.buffer
    .filter((message) => message.type === 'error')
    .map((message) => String(message.args[0]));
}

/** 里面这个元素所在的那一行此刻在不在亮：reveal 收下提示，那一行会滚出来、亮一下。 */
function isFlashing(inside: Element): boolean {
  const row = settingsRowAround(inside);
  return row instanceof HTMLElement && row.getAnimations().length > 0;
}

describe('一个插件都没有（需求 0235）', () => {
  test('设置照样打得开：系统组还是「通用」「外观」「快捷键」「插件」四个，点开每个都有内容', async () => {
    await renderWithPlugins({ plugins: [] });
    await userEvent.keyboard('{Meta>},{/Meta}');
    await expect.element(settingsPage).toBeVisible();
    const nav = page.getByRole('navigation', { name: '设置页签' });
    expect(
      nav
        .getByRole('button')
        .elements()
        .map((tab) => tab.textContent),
    ).toEqual(['通用', '外观', '快捷键', '插件']);
    await expect.element(nav.getByText('暂时为空')).toBeVisible();
    const firstCards = [
      ['通用', '通用'],
      ['外观', '外观'],
      ['快捷键', '快捷键'],
      ['插件', '已安装'],
    ] as const;
    for (const [tab, firstCard] of firstCards) {
      await userEvent.click(tabButton(tab));
      await expect.element(card(firstCard)).toBeVisible();
      expect(card(firstCard).element().textContent).not.toBe('');
    }
  });
});

describe('外壳交给 reveal 的入参，严格的 schema 都收（需求 0117）', () => {
  test('搜索跳到一行、往右开卡、点插件开详情、别处带多余字段打开到一处：没记下一条错误（reveal 一次都没被拒），带了行的那一行亮了', async () => {
    const { root } = await openSettings();
    // 搜索：path 是空的，提示交给起始那张卡，target 是起始卡的 {}
    await userEvent.fill(searchBox, '许可证');
    await expect.element(card('搜索结果').getByText('许可证', { exact: true })).toBeVisible();
    await userEvent.keyboard('{Enter}');
    await expect
      .poll(() => isFlashing(card('通用').getByText('许可证', { exact: true }).element()))
      .toBe(true);

    // 搜索：path 走到一处的表，target 是 { owner }，提示是 { row }
    await userEvent.fill(searchBox, '⌘W');
    await expect.element(card('搜索结果').getByText('快捷键 › 外壳').first()).toBeVisible();
    await userEvent.keyboard('{Enter}');
    await expect.poll(() => isFlashing(shortcutRow('外壳', '关页签').element())).toBe(true);

    // 设置里的卡往右开：速查点一处（提示是 null）、「插件」列表点一个插件开详情（target 是 { id }）
    await userEvent.click(card('快捷键').getByRole('button', { name: PICKER, exact: true }));
    await expect.element(card(PICKER).getByRole('table', { name: PICKER })).toBeVisible();
    await userEvent.click(tabButton('插件'));
    await userEvent.click(
      card('已安装').getByRole('button', { name: new RegExp(`^${PICKER}\\s`) }),
    );
    await expect.element(card(PICKER)).toBeVisible();

    // 别的插件打开设置到一处，target 多带了字段：外壳按 params 规范化掉，reveal 收到的只有 { owner }
    await root.settings.open('openatelier.settings/shortcuts-tab', {
      path: [
        {
          kind: 'openatelier.settings/shortcut-group',
          target: { owner: 'shell', extra: true },
        },
      ],
      hints: { row: 'shell:closeTab' },
    });
    await expect.poll(() => isFlashing(shortcutRow('外壳', '关页签').element())).toBe(true);
    expect(errorLogs(root)).toEqual([]);
  });
});

describe('「通用」（需求 0052）', () => {
  test('换语言：整个界面马上换过来；选回跟随系统又是中文', async () => {
    const { config } = await openSettings();
    await userEvent.click(card('通用').getByRole('button', { name: /^语言/ }));
    await userEvent.click(page.getByRole('menuitemcheckbox', { name: 'English' }));
    const englishPage = page.getByRole('region', { name: 'Settings' });
    const general = englishPage.getByRole('group', { name: 'General', exact: true });
    await expect.element(general.getByText('Open with')).toBeVisible();
    await expect.element(page.getByRole('textbox', { name: 'Search settings' })).toBeVisible();
    expect(config.updates).toHaveLength(1);
    await userEvent.click(general.getByRole('button', { name: /^Language/ }));
    await userEvent.click(page.getByRole('menuitemcheckbox', { name: 'Same as system' }));
    await expect.element(card('通用').getByText('打开时显示')).toBeVisible();
  });

  test('配置文件有写错的：顶上写着哪个文件、第几行、现在按什么算；改好了就没了', async () => {
    const { config } = await openSettings();
    config.setProblems('general', [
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
    config.setProblems('general', []);
    await expect.element(notice).not.toBeInTheDocument();
  });

  test('没连上后台：值不变，说一句为什么', async () => {
    const { config } = await openSettings();
    config.failNextUpdate(new RemoteError({ code: 'UNAVAILABLE', message: '没连上' }));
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
    await expect
      .element(card('快捷键').getByRole('button', { name: /^外壳/ }).getByRole('img'))
      .toBeVisible();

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
    const { config } = await openSettings();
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
    await userEvent.click(card('外壳').getByRole('heading', { name: '外壳' }));
    await expect.element(editor.getByRole('button', { name: '再加一个键' })).toBeVisible();
    expect(config.updates).toEqual([]);
  });

  test('组件的键盖住外壳的：两边都写清楚归谁', async () => {
    await openSettings();
    const pickerEditor = await editShortcut(PICKER, '前进');
    await expect
      .element(pickerEditor.getByText(`在「${PICKER}」里按 ⌘]，是这一条，不是外壳的「下一张卡」。`))
      .toBeVisible();
    const shellEditor = await editShortcut('外壳', '下一张卡');
    await expect
      .element(shellEditor.getByText(`在「${PICKER}」里按 ⌘]，是那里的「前进」，不是这一条。`))
      .toBeVisible();
  });
});
