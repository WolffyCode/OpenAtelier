import { formatMessage, type ClipboardErrorCode } from '@openatelier/sdk';
import type { messages } from '../../../i18n/messages.ts';
import type { ReadFailure } from '../models/read-failure.ts';
import type { TreeAction, TreeNotice } from '../models/tree-state.ts';

type Text = ReturnType<typeof messages.pick>;

/** 读文件夹为什么失败，写给人看。 */
export function failureText(failure: ReadFailure, text: Text): string {
  const texts: Readonly<Record<ReadFailure, string>> = {
    notFound: text.failedNotFound,
    permission: text.failedPermission,
    timeout: text.failedTimeout,
    offline: text.failedOffline,
    conflict: text.failedConflict,
    invalid: text.failedInvalid,
    other: text.failedOther,
  };
  return texts[failure];
}

/** 读文件为什么失败，写给人看。 */
export function fileFailureText(failure: ReadFailure, text: Text): string {
  const texts: Readonly<Record<ReadFailure, string>> = {
    notFound: text.fileFailedNotFound,
    permission: text.fileFailedPermission,
    timeout: text.fileFailedTimeout,
    offline: text.fileFailedOffline,
    conflict: text.failedConflict,
    invalid: text.failedInvalid,
    other: text.fileFailedOther,
  };
  return texts[failure];
}

/** 树顶上那条提示写什么：哪件事没成、为什么，上一步为什么不能撤销，或者拷贝路径为什么没写进剪贴板。 */
export function noticeTextOf(notice: TreeNotice, text: Text): string {
  if (notice.kind === 'irreversible') {
    return notice.reason === 'trash' ? text.cannotUndoTrash : text.cannotUndoReplace;
  }
  if (notice.kind === 'copyFailed') {
    const copyTexts: Readonly<Record<ClipboardErrorCode, string>> = {
      UNAVAILABLE: text.copyPathUnavailable,
      PERMISSION_DENIED: text.copyPathDenied,
      INTERNAL: text.copyPathFailed,
    };
    return copyTexts[notice.failure];
  }
  const templates: Readonly<Record<TreeAction, string>> = {
    create: text.noticeCreate,
    rename: text.noticeRename,
    trash: text.noticeTrash,
    reveal: text.noticeReveal,
    copyItems: text.noticeCopyItems,
    moveItems: text.noticeMoveItems,
    undo: text.noticeUndo,
  };
  return formatMessage(templates[notice.action], { reason: failureText(notice.failure, text) });
}
