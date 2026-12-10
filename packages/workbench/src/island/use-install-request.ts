import { useText } from '@openatelier/ui';
import { useCallback, useState } from 'react';
import type { AppUpdateActions } from '../app-update/app-update-context.ts';
import { updateMessages } from '../app-update/update-text.ts';

/** 要换到哪一版：装下好的新版，或者回到上一个版本。 */
export interface InstallTarget {
  readonly kind: 'install' | 'swapBack';
  readonly version: string;
}

/** 点了确认以后：等主进程回话（装得了应用就退出），或者装不了的原因。 */
export type InstallProgress =
  | { readonly kind: 'idle' }
  | { readonly kind: 'preparing' }
  | { readonly kind: 'refused'; readonly reason: string };

/** 装、退回这一下走到哪了，和怎么发起、怎么关掉被拒的原因。 */
export interface InstallRequest {
  readonly progress: InstallProgress;
  readonly start: (target: InstallTarget) => void;
  readonly clearRefusal: () => void;
}

const IDLE: InstallProgress = { kind: 'idle' };

/**
 * 确认以后交给 Mac 客户端的主进程去装（需求 0226、0227）：装得了应用就退出，这次调用不再有回音；装不了回原因，照原话显示，
 * 能再点一次。状态放在浮岛这一层、不放在面板里：等回话的那几秒里面板可能被关掉，关了再开还要看得到「正在准备安装…」
 * 或者被拒的原因。浏览器页面里没有主进程，直接说只能在 Mac 客户端里装。
 */
export function useInstallRequest(actions: AppUpdateActions | undefined): InstallRequest {
  const text = useText(updateMessages);
  const [progress, setProgress] = useState<InstallProgress>(IDLE);
  const start = useCallback(
    (target: InstallTarget) => {
      if (actions === undefined) {
        setProgress({ kind: 'refused', reason: text.updateDesktopOnly });
        return;
      }
      setProgress({ kind: 'preparing' });
      const request =
        target.kind === 'install' ? actions.install(target.version) : actions.swapBack();
      request.then(
        (refusal) => {
          if (refusal !== undefined) {
            setProgress({ kind: 'refused', reason: refusal.reason });
          }
        },
        (error: unknown) => {
          const reason = error instanceof Error ? error.message : String(error);
          setProgress({ kind: 'refused', reason });
        },
      );
    },
    [actions, text],
  );
  const clearRefusal = useCallback(() => setProgress(IDLE), []);
  return { progress, start, clearRefusal };
}
