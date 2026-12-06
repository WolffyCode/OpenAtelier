import * as filePicker from '@openatelier/plugin-file-picker';
import * as settings from '@openatelier/plugin-settings';
import { hostIdSchema, RemoteError, SHELL_SHORTCUTS } from '@openatelier/sdk';
import { createFakeFileService } from '@openatelier/testkit';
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

/** 一行设置的整行文字，按行名找。 */
function rowText(cardTitle: string, rowTitle: string): string | null | undefined {
  const title = card(cardTitle).getByText(rowTitle, { exact: true }).element();
  return title.closest('[data-settings-row]')?.textContent;
}

/** 「快捷键」里一处的一条，按名字找。 */
function shortcutRow(cardTitle: string, title: string) {
  return card(cardTitle).getByRole('button', { name: new RegExp(`^${title}`) });
}

/** 打开改一条快捷键的卡。 */
async function editShortcut(owner: string, title: string) {
  await userEvent.click(tabButton('快捷键'));
  await userEvent.click(card('快捷键').getByRole('button', { name: new RegExp(`^${owner}`) }));
  await userEvent.click(shortcutRow(owner, title));
  await expect.element(card(title)).toBeVisible();
  return card(title);
}

async function startRecording(editor: ReturnType<typeof card>): Promise<void> {
  await userEvent.click(editor.getByRole('button', { name: /再加一个键|设一个键/ }));
  await expect.element(editor.getByText('按下想用的键，Esc 取消')).toBeVisible();
}

async function record(editor: ReturnType<typeof card>, keys: string): Promise<void> {
  await startRecording(editor);
  await userEvent.keyboard(keys);
}

/** 鼠标停在窄条的设置上，提示写着什么。 */
async function expectSettingsTip(tip: string): Promise<void> {
  const rail = page.getByRole('navigation', { name: '画布列表' });
  await userEvent.hover(rail.getByRole('button', { name: '设置' }));
  await expect.element(page.getByRole('tooltip')).toHaveTextContent(tip);
  await userEvent.unhover(rail.getByRole('button', { name: '设置' }));
}

/** 起工作台、装上文件选择器和系统的设置页签，打开设置。 */
async function openSettings(appVersion = '1.2.0') {
  const rendered = await renderWithPlugins((root) => {
    root.provide(
      'fs',
      createFakeFileService({ hostId: HOST_ID, home: '/data/tester', entries: {} }).proxy,
    );
    root.plugin(filePicker);
    root.plugin(settings, { appVersion, keyboardPlatform: 'mac' });
  });
  await userEvent.keyboard('{Meta>},{/Meta}');
  await expect.element(settingsPage).toBeVisible();
  return rendered;
}

describe('系统的两个设置页签（需求 0048）', () => {
  test('只有「通用」「快捷键」，「组件」暂时为空；「通用」写着版本和许可证', async () => {
    await openSettings();
    const nav = page.getByRole('navigation', { name: '设置页签' });
    const tabs = nav.getByRole('button').elements();
    expect(tabs.map((tab) => tab.textContent)).toEqual(['通用', '快捷键']);
    await expect.element(nav.getByText('暂时为空')).toBeVisible();
    await expect.element(card('通用').getByText('版本')).toBeVisible();
    expect(rowText('通用', '版本')).toBe('版本1.2.0');
    expect(rowText('通用', '许可证')).toBe('许可证Apache-2.0');
  });

  test('还没发过版写「开发版」', async () => {
    await openSettings('0.0.0');
    await expect.element(card('通用').getByText('开发版')).toBeVisible();
  });

  test('「快捷键」先停在外壳：全部列出来，写着 Mac 的键；点「文件选择器」换成它的', async () => {
    await openSettings();
    await userEvent.click(tabButton('快捷键'));
    await expect.element(card('外壳').getByText('在哪都有效')).toBeVisible();
    expect(card('外壳').getByRole('button').elements()).toHaveLength(
      Object.keys(SHELL_SHORTCUTS).length,
    );
    await expect.element(shortcutRow('外壳', '关页签')).toHaveTextContent('关页签⌘W');
    await expect.element(shortcutRow('外壳', '全屏')).toHaveTextContent('全屏⌘↩⌃⌘F');
    const owners = card('快捷键').getByRole('button');
    expect(owners.elements().map((owner) => owner.textContent)).toEqual(['外壳', PICKER]);
    await expect.element(owners.nth(0)).toHaveAttribute('aria-current', 'true');

    await userEvent.click(owners.nth(1));
    await expect.element(card(PICKER).getByText(`「${PICKER}」开着时有效`)).toBeVisible();
    await expect.element(shortcutRow(PICKER, '显示隐藏文件')).toHaveTextContent('显示隐藏文件⇧⌘.');
    await expect.element(owners.nth(1)).toHaveAttribute('aria-current', 'true');
    await expect.element(card('外壳')).not.toBeInTheDocument();
  });

  test('按键搜：⌘W、cmd w 都搜到「关页签」，↩ 直接开到改它的那张卡', async () => {
    await openSettings();
    await userEvent.fill(searchBox, 'cmd w');
    await expect.element(card('搜索结果').getByText('快捷键 › 外壳')).toBeVisible();
    expect(card('搜索结果').getByRole('button').elements()).toHaveLength(1);
    await userEvent.fill(searchBox, '⌘W');
    await expect.element(card('搜索结果').getByText('快捷键 › 外壳')).toBeVisible();
    await userEvent.keyboard('{Enter}');
    await expect.element(card('关页签').getByText('⌘W')).toBeVisible();
    await expect.element(shortcutRow('外壳', '关页签')).toHaveAttribute('aria-current', 'true');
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
    await expect
      .element(shortcutRow('外壳', OPEN_SETTINGS).getByRole('img', { name: '改过' }))
      .toBeVisible();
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
    await userEvent.click(card('下一张卡').getByRole('heading'));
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
