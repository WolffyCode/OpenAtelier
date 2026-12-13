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

const SHORTCUTS = '快捷键';
const RECORDING = '按下新的组合键';

/** 「快捷键」那一层（需求 0292：只有一层）。 */
export function shortcutsLayer() {
  return settingsLayer(SHORTCUTS);
}

/** 一条快捷键的键帽那一组，按名字找：字是它的几个键，几个之间写「或」，没键写「不用」。 */
export function shortcutKeys(title: string) {
  return shortcutsLayer().getByRole('group', { name: `「${title}」的键` });
}

/** 点左栏「快捷键」，等那一层出来。 */
export async function openShortcuts(): Promise<void> {
  await userEvent.click(settingsNavItem(SHORTCUTS));
  await expect.element(shortcutsLayer()).toBeVisible();
}

/**
 * 在键帽上原地改：点一条的 `key` 那个键帽换掉它；`key` 不给是点「＋」在最后再加一个（没键时点「不用」）。等蓝框出来。
 */
export async function editShortcut(title: string, key?: string): Promise<void> {
  const keys = shortcutKeys(title);
  const name =
    key === undefined ? new RegExp(`^给「${title}」(再加|设)一个键$`) : `改「${title}」的 ${key}`;
  await userEvent.click(keys.getByRole('button', { name }));
  await expect.element(keys.getByText(RECORDING)).toBeVisible();
}

/** 点了键帽、按下 `keys`（userEvent.keyboard 的写法）。 */
export async function record(title: string, keys: string, key?: string): Promise<void> {
  await editShortcut(title, key);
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
