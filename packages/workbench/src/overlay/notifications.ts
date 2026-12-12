import { formatMessage, type LocalizedText, type NotificationsApi } from '@openatelier/sdk';
import type { OverlaysApi } from '@openatelier/ui';
import { messages } from '../messages.ts';

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 通知和报错服务 `openatelier.shell/notifications` 的实现（需求 0273）：操作没成功时底部提示「操作没成功：原因」，提示按此刻的
 * 界面语言显示；记错进工作台的日志。
 */
export function notificationsOf(
  overlays: OverlaysApi,
  reportError: (message: string, error: unknown) => void,
): NotificationsApi {
  return {
    reportFailure: (error) => {
      const template = messages.ref('commandFailed');
      const reason = reasonOf(error);
      const text: LocalizedText = {
        'zh-CN': formatMessage(template['zh-CN'], { reason }),
        en: formatMessage(template.en, { reason }),
      };
      overlays.showToast(text, 'warn');
    },
    reportError,
  };
}
