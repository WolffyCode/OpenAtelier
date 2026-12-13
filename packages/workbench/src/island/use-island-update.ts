import type { AppUpdateEntry } from '@openatelier/client-core';
import type { AppUpdateView } from '@openatelier/sdk';
import { useAppUpdateEntry, useAppUpdateView } from '../app-update/use-app-update.ts';
import { useInstallRequest, type InstallRequest } from './use-install-request.ts';

/** 浮岛上的软件更新：入口（没交进来是 undefined）、此刻的样子、装和退回走到哪了。 */
export interface IslandUpdate {
  readonly entry: AppUpdateEntry | undefined;
  readonly view: AppUpdateView;
  readonly install: InstallRequest;
}

/**
 * 浮岛上的「更新」按钮出不出（设计第 9.1 节）：开着设置时不出；状态该让人看一眼（小圆点）、更新面板开着或正在缩回去、正在准备
 * 安装或者装不了还没看过原因时出。应用菜单的「检查更新…」开到设置的「关于」（需求 0288），不经浮岛。
 */
export function isUpdateButtonShown(
  update: IslandUpdate,
  input: { readonly isPanelShown: boolean; readonly isSettingsOpen: boolean },
): boolean {
  if (input.isSettingsOpen) {
    return false;
  }
  const isInstallPending = update.install.progress.kind !== 'idle';
  return update.view.signal !== 'none' || input.isPanelShown || isInstallPending;
}

/** 浮岛上的软件更新（需求 0227）：取入口和状态，管装、退回的进度。 */
export function useIslandUpdate(): IslandUpdate {
  const entry = useAppUpdateEntry();
  const view = useAppUpdateView(entry);
  const install = useInstallRequest(entry?.actions);
  return { entry, view, install };
}
