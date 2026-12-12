import { settingsEntryContract } from '@openatelier/sdk';
import type { AppUpdateView } from '@openatelier/client-core';
import { useEffect, useState, type RefObject } from 'react';
import {
  useAppUpdateEntry,
  useAppUpdateView,
  type AppUpdateEntry,
} from '../app-update/app-update-context.ts';
import { useWorkbench } from '../workbench-context.ts';
import { useIslandStore } from './island-store.ts';
import { useInstallRequest, type InstallRequest } from './use-install-request.ts';
import { closeSettingsIfOpen } from '@openatelier/ui';
import { useShellService } from '../shell-service.ts';

/** 浮岛上的软件更新：入口（没交进来是 undefined）、此刻的样子、装和退回走到哪了。 */
export interface IslandUpdate {
  readonly entry: AppUpdateEntry | undefined;
  readonly view: AppUpdateView;
  readonly install: InstallRequest;
  /** 应用菜单要打开更新面板、还在等浮岛停稳：按钮这时就该出来，面板从它那里弹。 */
  readonly isPanelRequested: boolean;
}

/**
 * 浮岛上的「更新」按钮出不出（设计第 9.1 节）：开着设置时不出；状态该让人看一眼（小圆点）、更新面板开着或正在缩回去、
 * 应用菜单要打开面板、正在准备安装或者装不了还没看过原因时出。
 */
export function isUpdateButtonShown(
  update: IslandUpdate,
  input: { readonly isPanelShown: boolean; readonly isSettingsOpen: boolean },
): boolean {
  if (input.isSettingsOpen) {
    return false;
  }
  const isInstallPending = update.install.progress.kind !== 'idle';
  return (
    update.view.signal !== 'none' ||
    input.isPanelShown ||
    update.isPanelRequested ||
    isInstallPending
  );
}

/**
 * 浮岛上的软件更新（需求 0227）：取入口和状态，管装、退回的进度；应用菜单点了「检查更新…」时关掉设置、把圆点展开、
 * 查一次，让更新按钮先出来，等浮岛连同按钮的动画都停了再弹出更新面板。`isHidden` 是浮岛此刻收着或开着设置。
 */
export function useIslandUpdate(input: {
  readonly barRef: RefObject<HTMLElement | null>;
  readonly isHidden: boolean;
  readonly openPanel: () => void;
}): IslandUpdate {
  const { barRef, isHidden, openPanel } = input;
  const { runtime } = useWorkbench();
  const settings = useShellService(settingsEntryContract);
  const island = useIslandStore();
  const entry = useAppUpdateEntry();
  const view = useAppUpdateView(entry);
  const install = useInstallRequest(entry?.actions);
  const [isPanelRequested, setIsPanelRequested] = useState(false);
  useEffect(() => {
    if (entry?.onOpenRequest === undefined) {
      return undefined;
    }
    return entry.onOpenRequest(() => {
      closeSettingsIfOpen(settings);
      if (island.getState().isCollapsed) {
        island.getState().toggleCollapsed();
      }
      setIsPanelRequested(true);
      entry.service
        .check(true)
        .catch((error: unknown) => runtime.reportError('没能检查更新', error));
    });
  }, [entry, runtime, settings, island]);
  useEffect(() => {
    const bar = barRef.current;
    if (!isPanelRequested || isHidden || bar === null) {
      return undefined;
    }
    let isCancelled = false;
    // 面板按浮岛的框摆。刚从圆点展开时浮岛还在放大，量到的框是缩着的；按钮在上一次提交里才出来时，浮岛变宽了要重新摆。
    // 所以按钮先出来（isPanelRequested 算进按钮出不出），再等浮岛里所有动画都停了才弹。allSettled 不会失败：被打断的也算停了
    const settling = bar.getAnimations({ subtree: true }).map((animation) => animation.finished);
    void Promise.allSettled(settling).then(() => {
      if (isCancelled) {
        return;
      }
      setIsPanelRequested(false);
      openPanel();
    });
    return () => {
      isCancelled = true;
    };
  }, [barRef, isPanelRequested, isHidden, openPanel]);
  return { entry, view, install, isPanelRequested };
}
