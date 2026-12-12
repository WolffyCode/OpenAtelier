import type { UiGroupNotice, WorkbenchRuntime } from '@openatelier/client-core';
import { formatMessage, type Locale, type UiRole } from '@openatelier/sdk';
import { overlaysContract } from '@openatelier/ui';
import { messages } from './messages.ts';
import { safeModeOf } from './workbench-providers.tsx';

// 缺了一块、有了新版本的提示留久一点：用户要来得及点「恢复插件…」「重新载入界面」
const ACTION_NOTICE_MS = 10_000;

/** 角色的名字（画布、侧边栏、设置）：提示和安全模式页都按它说，不说插件 id。 */
export function roleNameOf(role: UiRole, text: ReturnType<typeof messages.pick>): string {
  if (role === 'canvas') {
    return text.uiRoleCanvas;
  }
  return role === 'sidebar' ? text.uiRoleSidebar : text.uiRoleSettings;
}

/** 正在整页重载的那几种只出一句：是哪种说哪句。 */
const RELOADING_TEXT = {
  reloading: 'uiPluginReloading',
  'timed-out': 'uiPluginTimedOut',
  updating: 'uiPluginUpdating',
} as const;

/**
 * 界面系统插件起不来、换了版本时告诉用户（需求 0265、0269）：按角色说是画布、侧边栏还是设置，不说插件 id。要整页重载的只出一句；
 * 这次只缺它的带「恢复插件…」，打开内核的安全模式页（需求 0267）；别的窗口里换了版本的带「重新载入界面」（`reloadPage`）。
 */
export function showUiGroupNotice(
  notice: UiGroupNotice,
  where: {
    readonly runtime: WorkbenchRuntime;
    readonly locale: Locale;
    readonly reloadPage: () => void;
  },
): void {
  const { runtime, locale } = where;
  const text = messages.pick(locale);
  const role = roleNameOf(notice.role, text);
  const overlays = runtime.shellServices.kernelFacade(overlaysContract);
  if (notice.kind === 'missing') {
    overlays.showActionToast({
      text: formatMessage(text.uiPluginMissing, { role }),
      action: { label: text.recoverPlugins, run: () => safeModeOf(runtime).open('requested') },
      durationMs: ACTION_NOTICE_MS,
    });
    return;
  }
  if (notice.kind === 'updated') {
    overlays.showActionToast({
      text: formatMessage(text.uiPluginUpdated, { role }),
      action: { label: text.reloadUi, run: where.reloadPage },
      durationMs: ACTION_NOTICE_MS,
    });
    return;
  }
  overlays.showToast(formatMessage(text[RELOADING_TEXT[notice.kind]], { role }), 'warn');
}
