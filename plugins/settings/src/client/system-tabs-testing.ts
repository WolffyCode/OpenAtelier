// 系统页签的页面测试共用的（需求 0048、0242，0269 从 apps/web 搬来）：装上正式的设置、打开它，按名字找行，录键，看 reveal 的结果
import { expect } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import {
  REAL_SETTINGS,
  renderSettingsWith,
  settingsLayer,
  settingsRegion,
  settingsNavItem,
  type RenderedSettings,
  type SettingsView,
} from './page/settings-testing.tsx';

const SETTINGS_ROW = '[data-settings-row]';

/** 里面这个元素所在的那一行设置（或表里的一行）。 */
function settingsRowAround(inside: Element): Element | null {
  return inside.closest(SETTINGS_ROW);
}

/** 一行设置的整行文字，按行名找。 */
export function rowText(cardTitle: string, rowTitle: string): string | null | undefined {
  return settingsRowAround(settingsLayer(cardTitle).getByText(rowTitle, { exact: true }).element())
    ?.textContent;
}

/** 「快捷键」里一处的表上，一条的键那一格（点它展开改键），按名字找。 */
export function shortcutRow(cardTitle: string, title: string) {
  return settingsLayer(cardTitle).getByRole('button', { name: `改「${title}」的键` });
}

/** 从速查点开一处的表，在表里展开改一条（需求 0081）；改键就在这一处的卡里。 */
export async function editShortcut(owner: string, title: string) {
  await userEvent.click(settingsNavItem('快捷键'));
  await userEvent.click(
    settingsLayer('快捷键').getByRole('button', { name: new RegExp(`^${owner}`) }),
  );
  await userEvent.click(shortcutRow(owner, title));
  const editor = settingsLayer(owner).getByRole('group', { name: `改「${title}」的键` });
  await expect.element(editor).toBeVisible();
  return editor;
}

export async function startRecording(editor: ReturnType<typeof settingsLayer>): Promise<void> {
  await userEvent.click(editor.getByRole('button', { name: /再加一个键|设一个键/ }));
  await expect.element(editor.getByText('按下想用的键，Esc 取消')).toBeVisible();
}

export async function record(
  editor: ReturnType<typeof settingsLayer>,
  keys: string,
): Promise<void> {
  await startRecording(editor);
  await userEvent.keyboard(keys);
}

/** 浮岛上的齿轮（需求 0196）悬停提示写着什么。 */
export async function expectSettingsTip(tip: string): Promise<void> {
  const gear = page.getByRole('toolbar', { name: '浮岛' }).getByRole('button', { name: '设置' });
  await expect.element(gear).toHaveAttribute('title', tip);
}

/** 装上正式的设置，照 `view` 画工作台（软件版本、系统语言），按 ⌘, 打开、点进「通用」。 */
export async function openSettings(view: SettingsView = {}): Promise<RenderedSettings> {
  const rendered = await renderSettingsWith(REAL_SETTINGS, view);
  await userEvent.keyboard('{Meta>},{/Meta}');
  await expect.element(settingsRegion).toBeVisible();
  await userEvent.click(settingsNavItem('通用'));
  return rendered;
}

/** 里面这个元素所在的那一行此刻在不在亮：reveal 收下提示，那一行会滚出来、亮一下。 */
export function isFlashing(inside: Element): boolean {
  const row = settingsRowAround(inside);
  return row instanceof HTMLElement && row.getAnimations().length > 0;
}
