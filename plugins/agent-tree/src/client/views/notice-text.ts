import { formatMessage, type ClipboardErrorCode } from '@openatelier/sdk';
import type { treeMessages } from '../../../i18n/tree-messages.ts';
import type { TreeNotice } from '../models/tree.ts';

type Text = ReturnType<typeof treeMessages.pick>;

// 带原因的提示用哪条文案，文案里的 {reason} 换成原因
const REASON_MESSAGES = {
  addProjectFailed: 'addProjectFailed',
  renameFailed: 'renameFailed',
  archiveFailed: 'archiveFailed',
  unarchiveFailed: 'unarchiveFailed',
  markReadFailed: 'markReadFailed',
  markUnreadFailed: 'markUnreadFailed',
  forkFailed: 'forkFailed',
  revealFailed: 'revealFailed',
  exportFailed: 'exportFailed',
} as const satisfies Record<
  Exclude<TreeNotice['kind'], 'copyFailed' | 'exported' | 'exportTooLong'>,
  keyof Text
>;

// 拷不进剪贴板按失败码说原因（需求 0123，照目录树 0115 的说法）
const COPY_MESSAGES = {
  UNAVAILABLE: 'copyUnavailable',
  PERMISSION_DENIED: 'copyDenied',
  INTERNAL: 'copyFailed',
} as const satisfies Record<ClipboardErrorCode, keyof Text>;

/** 树顶上那条提示写什么：哪件事没成、为什么。 */
export function noticeTextOf(notice: TreeNotice, text: Text): string {
  if (notice.kind === 'copyFailed') {
    return text[COPY_MESSAGES[notice.failure]];
  }
  if (notice.kind === 'exported') {
    return formatMessage(text.exported, { path: notice.path });
  }
  if (notice.kind === 'exportTooLong') {
    return text.exportTooLong;
  }
  return formatMessage(text[REASON_MESSAGES[notice.kind]], { reason: notice.reason });
}
