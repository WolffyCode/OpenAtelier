import { formatMessage } from '@openatelier/sdk';
import { useText } from '@openatelier/ui';
import { useCallback } from 'react';
import { messages } from './messages.ts';
import { useOverlays } from './overlay/overlay-store.ts';

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 界面上发的命令失败时怎么告诉用户：底部提示「操作没成功：原因」，不往外抛。 */
export function useReportFailure(): (error: unknown) => void {
  const text = useText(messages);
  const showToast = useOverlays((state) => state.showToast);
  return useCallback(
    (error: unknown) =>
      showToast(formatMessage(text.commandFailed, { reason: reasonOf(error) }), 'warn'),
    [text, showToast],
  );
}
