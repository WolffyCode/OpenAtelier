import type { UiGroupNotice, WorkbenchRuntime } from '@openatelier/client-core';
import { formatMessage, type Locale, type UiRole } from '@openatelier/sdk';
import { overlaysContract, settingsEntryContract } from '@openatelier/ui';
import { messages } from './messages.ts';

// 缺了一块的提示留久一点：用户要来得及点「恢复插件…」
const MISSING_NOTICE_MS = 10_000;

function roleNameOf(role: UiRole, text: ReturnType<typeof messages.pick>): string {
  if (role === 'canvas') {
    return text.uiRoleCanvas;
  }
  return role === 'sidebar' ? text.uiRoleSidebar : text.uiRoleSettings;
}

/**
 * 界面系统插件起不来时告诉用户（需求 0265）：按角色说是画布、侧边栏还是设置，不说插件 id。要整页重载的只出一句；这次只缺它的
 * 带「恢复插件…」，先打开「界面插件」页（安全模式页的恢复入口随需求 0267）。
 */
export function showUiGroupNotice(
  notice: UiGroupNotice,
  where: {
    readonly runtime: WorkbenchRuntime;
    readonly locale: Locale;
    /** 「恢复插件…」没打开时记一笔。 */
    readonly onError: (error: unknown) => void;
  },
): void {
  const { runtime, locale, onError } = where;
  const text = messages.pick(locale);
  const role = roleNameOf(notice.role, text);
  const overlays = runtime.shellServices.kernelFacade(overlaysContract);
  if (notice.kind !== 'missing') {
    const template = notice.kind === 'timed-out' ? text.uiPluginTimedOut : text.uiPluginReloading;
    overlays.showToast(formatMessage(template, { role }), 'warn');
    return;
  }
  const settingsEntry = runtime.shellServices.kernelFacade(settingsEntryContract);
  overlays.showActionToast({
    text: formatMessage(text.uiPluginMissing, { role }),
    action: {
      label: text.recoverPlugins,
      run: () => {
        settingsEntry.openPlugins().catch(onError);
      },
    },
    durationMs: MISSING_NOTICE_MS,
  });
}
