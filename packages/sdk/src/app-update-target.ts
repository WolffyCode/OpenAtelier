import type { AppUpdateState } from '@openatelier/protocol';

/** 要换到哪一版：装下好的新版，或者回到上一个版本。 */
export interface UpdateTarget {
  readonly kind: 'install' | 'swapBack';
  readonly version: string;
}

/**
 * 确认那一步要换到的那一版还在不在：已下好的被撤回、上一个版本没了，确认就收起来，不停在旧版本上（需求 0227、0288）。放在 sdk：
 * 浮岛和设置「关于」的模型都要它，设置插件的模型不带 DOM、引不了 ui。
 */
export function isStillOffered(target: UpdateTarget, state: AppUpdateState): boolean {
  if (target.kind === 'install') {
    return state.phase === 'ready' && state.release?.version === target.version;
  }
  return state.previous?.version === target.version;
}
