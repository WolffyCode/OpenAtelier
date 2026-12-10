import type { KeyboardSettings, Locale } from '@openatelier/sdk';
import { Workbench, type WorkbenchProps } from '@openatelier/workbench';
import { useEffect, useSyncExternalStore, type ReactNode } from 'react';
import type { LiveValue } from './live-settings.ts';

/** {@link LiveWorkbench} 的参数：跟工作台一样，只是语言和键盘设置会变。 */
export interface LiveWorkbenchProps extends Omit<WorkbenchProps, 'keyboard' | 'locale'> {
  readonly keyboard: LiveValue<KeyboardSettings>;
  readonly locale: LiveValue<Locale>;
  /**
   * 画布画出第一帧时调一次（需求 0226：Mac 客户端据此判新换上的版本「起好了」）。工作台第一次提交以后再等两个动画帧：
   * 第一帧之前浏览器才开始画，第二个回调时第一帧已经画出去了。画布渲染时出错的版本提交不了，也就不会报。
   */
  readonly onFirstFrame?: (() => void) | undefined;
}

/** 工作台，语言和快捷键跟着配置变（需求 0052）。 */
export function LiveWorkbench(props: LiveWorkbenchProps): ReactNode {
  const keyboard = useSyncExternalStore(props.keyboard.subscribe, props.keyboard.get);
  const locale = useSyncExternalStore(props.locale.subscribe, props.locale.get);
  const { onFirstFrame, ...workbenchProps } = props;
  useEffect(() => {
    if (onFirstFrame === undefined) {
      return undefined;
    }
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(onFirstFrame);
    });
    return () => cancelAnimationFrame(frame);
  }, [onFirstFrame]);
  return <Workbench {...workbenchProps} keyboard={keyboard} locale={locale} />;
}
