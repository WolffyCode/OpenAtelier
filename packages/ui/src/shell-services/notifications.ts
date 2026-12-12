import { shellNotificationsRules } from '@openatelier/protocol';
import { pageContractOf } from '@openatelier/sdk';

/**
 * 内核的通知和报错 `openatelier.shell/notifications`（需求 0273）。写成函数属性而不是方法：使用方常把它们单独取出来交下去，
 * 方法签名会被当成要绑 this。
 */
export interface NotificationsApi {
  /** 界面上发的一个操作没成功：底部提示「操作没成功：原因」，不往外抛。 */
  readonly reportFailure: (error: unknown) => void;
  /** 界面上出的错（视图渲染出错、组件的回调出错）记进日志，用户看不到。 */
  readonly reportError: (message: string, error: unknown) => void;
}

/** 通知和报错的契约。 */
export const notificationsContract = pageContractOf<NotificationsApi>(shellNotificationsRules);
