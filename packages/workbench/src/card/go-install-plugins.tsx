import { Button, useText } from '@openatelier/ui';
import type { ReactNode } from 'react';
import { useReportFailure } from '../command-feedback.ts';
import { messages } from '../messages.ts';
import { PLUGINS_TAB_ID } from '../settings/system-tabs/plugins-tab.ts';
import { useWorkbench } from '../workbench-context.ts';

/**
 * 「去装插件」：直接打开设置的「插件」页签（设计第 7.4 节）。空画布正中、空宫格里一个插件都没有时都放它（需求 0255、0260）。
 */
export function GoInstallPluginsButton(): ReactNode {
  const text = useText(messages);
  const { runtime } = useWorkbench();
  const reportFailure = useReportFailure();
  return (
    <Button
      onClick={() => {
        runtime.settings.open(PLUGINS_TAB_ID).catch(reportFailure);
      }}
    >
      {text.goInstallPlugins}
    </Button>
  );
}
