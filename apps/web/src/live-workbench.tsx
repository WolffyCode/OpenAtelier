import type { KeyboardSettings, Locale } from '@openatelier/sdk';
import { Workbench, type WorkbenchProps } from '@openatelier/workbench';
import { useEffect, useSyncExternalStore, type ReactNode } from 'react';
import type { LiveValue } from './live-settings.ts';

/** {@link LiveWorkbench} 的参数：跟工作台一样，只是语言和键盘设置会变。 */
export interface LiveWorkbenchProps extends Omit<WorkbenchProps, 'keyboard' | 'locale'> {
  readonly keyboard: LiveValue<KeyboardSettings>;
  readonly locale: LiveValue<Locale>;
  /**
   * 内核页面的根第一次提交以后调一次（需求 0226、0265：Mac 客户端据此判新换上的软件「起好了」）。跟画布分开：画布是界面系统
   * 插件，它坏了有版本组换回、换完还坏出安全模式页，用户在那里照样能更新、退回软件，不该把整个软件退回去。不等动画帧：窗口被
   * 完全遮住、切到别的桌面时 Chromium 可能停掉动画帧，用户点了安装马上切走，新版就会被误判起不来、自动退回。
   */
  readonly onPageReady?: (() => void) | undefined;
}

/** 内核页面的根：工作台，语言和快捷键跟着配置变（需求 0052）。 */
export function LiveWorkbench(props: LiveWorkbenchProps): ReactNode {
  const keyboard = useSyncExternalStore(props.keyboard.subscribe, props.keyboard.get);
  const locale = useSyncExternalStore(props.locale.subscribe, props.locale.get);
  const { onPageReady, ...workbenchProps } = props;
  useEffect(() => {
    onPageReady?.();
  }, [onPageReady]);
  return <Workbench {...workbenchProps} keyboard={keyboard} locale={locale} />;
}
