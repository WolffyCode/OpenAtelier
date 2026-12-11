// 设置页面的组件测试共用的（需求 0048、0242）：打开设置、按名字找卡和行、录键、看 reveal 的结果
import { createClientAppInfo, type WorkbenchRuntime } from '@openatelier/client-core';
import type { Context } from '@openatelier/sdk';
import type { TestPlugin } from '@openatelier/testkit';
import { expect } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { renderWithPlugins } from './workbench-testing.tsx';

export const settingsPage = page.getByRole('region', { name: '设置' });
export const searchBox = page.getByRole('textbox', { name: '搜索设置' });

export function card(title: string) {
  return settingsPage.getByRole('group', { name: title, exact: true });
}

export function tabButton(title: string) {
  return page
    .getByRole('navigation', { name: '设置页签' })
    .getByRole('button', { name: new RegExp(`^${title}`) });
}

const SETTINGS_ROW = '[data-settings-row]';

/** 里面这个元素所在的那一行设置（或表里的一行）。 */
export function settingsRowAround(inside: Element): Element | null {
  return inside.closest(SETTINGS_ROW);
}

/** 一行设置的整行文字，按行名找。 */
export function rowText(cardTitle: string, rowTitle: string): string | null | undefined {
  return settingsRowAround(card(cardTitle).getByText(rowTitle, { exact: true }).element())
    ?.textContent;
}

/** 「快捷键」里一处的表上，一条的键那一格（点它展开改键），按名字找。 */
export function shortcutRow(cardTitle: string, title: string) {
  return card(cardTitle).getByRole('button', { name: `改「${title}」的键` });
}

/** 从速查点开一处的表，在表里展开改一条（需求 0081）；改键就在这一处的卡里。 */
export async function editShortcut(owner: string, title: string) {
  await userEvent.click(tabButton('快捷键'));
  await userEvent.click(card('快捷键').getByRole('button', { name: new RegExp(`^${owner}`) }));
  await userEvent.click(shortcutRow(owner, title));
  const editor = card(owner).getByRole('group', { name: `改「${title}」的键` });
  await expect.element(editor).toBeVisible();
  return editor;
}

export async function startRecording(editor: ReturnType<typeof card>): Promise<void> {
  await userEvent.click(editor.getByRole('button', { name: /再加一个键|设一个键/ }));
  await expect.element(editor.getByText('按下想用的键，Esc 取消')).toBeVisible();
}

export async function record(editor: ReturnType<typeof card>, keys: string): Promise<void> {
  await startRecording(editor);
  await userEvent.keyboard(keys);
}

/** 浮岛上的齿轮（需求 0196）悬停提示写着什么。 */
export async function expectSettingsTip(tip: string): Promise<void> {
  const gear = page.getByRole('toolbar', { name: '浮岛' }).getByRole('button', { name: '设置' });
  await expect.element(gear).toHaveAttribute('title', tip);
}

/** {@link openSettings} 装什么；都不写是一个插件都不装、正式版的号。 */
export interface SettingsSetup {
  readonly appVersion?: string;
  readonly plugins?: readonly TestPlugin[];
  /** 插件要的、工作台不提供的服务，在装插件之前放到根上。 */
  readonly services?: (root: Context) => void;
}

/** 起工作台（系统的设置页签在壳子里）、经加载器装上 `plugins`，打开设置。 */
export async function openSettings(setup: SettingsSetup = {}): Promise<{
  root: Context;
  runtime: WorkbenchRuntime;
  config: Awaited<ReturnType<typeof renderWithPlugins>>['config'];
}> {
  const rendered = await renderWithPlugins({
    ...(setup.services === undefined ? {} : { services: setup.services }),
    plugins: setup.plugins ?? [],
    app: createClientAppInfo({
      version: setup.appVersion ?? '1.2.0-release',
      keyboardPlatform: 'mac',
    }),
  });
  await userEvent.keyboard('{Meta>},{/Meta}');
  await expect.element(settingsPage).toBeVisible();
  return rendered;
}

/**
 * 记下的 error 级日志。外壳把 reveal 的错吞掉、只记日志（`revealIn`），被拒了界面上看不出来；不按外壳的文案挑，
 * 这条流程里正常时一条 error 都没有。
 */
export function errorLogs(root: Context): readonly string[] {
  return root.logger.buffer
    .filter((message) => message.type === 'error')
    .map((message) => String(message.args[0]));
}

/** 里面这个元素所在的那一行此刻在不在亮：reveal 收下提示，那一行会滚出来、亮一下。 */
export function isFlashing(inside: Element): boolean {
  const row = settingsRowAround(inside);
  return row instanceof HTMLElement && row.getAnimations().length > 0;
}
