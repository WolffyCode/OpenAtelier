import type { WorkbenchRuntime } from '@openatelier/client-core';
import { safeModeContract, settingsEntryContract, withSettingsOrSafeMode } from '@openatelier/sdk';

/**
 * 应用菜单的「检查更新…」（需求 0288）：经设置入口开到「系统 › 关于」、手动查一次；设置入口不在（没人担设置、设置没起来）就开
 * 安全模式页，那里也有软件那一节。浮岛上的更新按钮要删（0275），菜单不经浮岛。只有 Mac 客户端有菜单：入口里没有打开请求就不听。
 * 跟着运行时一辈子，不撤。
 */
export function followCheckForUpdatesMenu(
  runtime: Pick<WorkbenchRuntime, 'appUpdate' | 'shellServices' | 'reportError'>,
): void {
  const entry = runtime.appUpdate;
  if (entry?.onOpenRequest === undefined) {
    return;
  }
  const settings = runtime.shellServices.kernelFacade(settingsEntryContract);
  const safeMode = runtime.shellServices.kernelFacade(safeModeContract);
  const reportWith =
    (message: string) =>
    (error: unknown): void =>
      runtime.reportError(message, error);
  entry.onOpenRequest(() => {
    const openAbout = withSettingsOrSafeMode(settings, safeMode, (opened) => {
      opened.open({ to: 'about' }).catch(reportWith('没能打开设置的「关于」'));
    });
    openAbout.catch(reportWith('没能打开设置的「关于」'));
    entry.service.check(true).catch(reportWith('没能检查更新'));
  });
}
