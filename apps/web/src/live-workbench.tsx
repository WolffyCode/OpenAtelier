import type { KeyboardSettings, Locale } from '@openatelier/sdk';
import { Workbench, type WorkbenchProps } from '@openatelier/workbench';
import { useSyncExternalStore, type ReactNode } from 'react';
import type { LiveValue } from './live-settings.ts';

/** {@link LiveWorkbench} 的参数：跟工作台一样，只是语言和键盘设置会变。 */
export interface LiveWorkbenchProps extends Omit<WorkbenchProps, 'keyboard' | 'locale'> {
  readonly keyboard: LiveValue<KeyboardSettings>;
  readonly locale: LiveValue<Locale>;
}

/** 工作台，语言和快捷键跟着配置变（需求 0052）。 */
export function LiveWorkbench(props: LiveWorkbenchProps): ReactNode {
  const keyboard = useSyncExternalStore(props.keyboard.subscribe, props.keyboard.get);
  const locale = useSyncExternalStore(props.locale.subscribe, props.locale.get);
  return <Workbench {...props} keyboard={keyboard} locale={locale} />;
}
