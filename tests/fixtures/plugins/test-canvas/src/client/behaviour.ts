import type { LayerId } from '@openatelier/sdk';

/** 这个假插件怎么起（测试按版本盖掉这一份，见 testkit 的 `uiRolePlugin`）。 */
export interface Behaviour {
  /** 画在根上的字：哪个角色、哪一版，端到端按它认现在跑的是谁。 */
  readonly label: string;
  readonly layer: LayerId;
  /** 页面地址里带这个查询参数时 `apply` 抛错；空字符串是一直抛，`null` 是不抛。 */
  readonly failsWhenQueryHas: string | null;
  /** 页面上 import 求值晚这么久才完（毫秒）。 */
  readonly delayMs: number;
  readonly shouldReportFirstFrame: boolean;
}

export const BEHAVIOUR: Behaviour = {
  label: '假画布',
  layer: 'canvas',
  failsWhenQueryHas: null,
  delayMs: 0,
  shouldReportFirstFrame: true,
};
