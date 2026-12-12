import { Button, useText, notificationsContract, settingsEntryContract } from '@openatelier/ui';
import type { ReactNode } from 'react';
import { canvasMessages } from '../canvas/canvas-messages.ts';
import { withSettingsOrSafeMode } from '../safe-mode/safe-mode-control.ts';
import { useSafeModeStore } from '../safe-mode/safe-mode-store.ts';
import { useShellService } from '../shell-service.ts';

/**
 * 「去装插件」：直接打开设置的「插件」页签（设计第 7.4 节）；设置起不来时开安全模式页（0283 复审）。空画布正中、空宫格里一个插件都没有时都放它（需求 0255、0260）。
 */
export function GoInstallPluginsButton(): ReactNode {
  const text = useText(canvasMessages);
  const settings = useShellService(settingsEntryContract);
  const safeMode = useSafeModeStore();
  const { reportFailure } = useShellService(notificationsContract);
  return (
    <Button
      onClick={() => {
        withSettingsOrSafeMode(settings, safeMode, (entry) => {
          entry.openPlugins().catch(reportFailure);
        });
      }}
    >
      {text.goInstallPlugins}
    </Button>
  );
}
