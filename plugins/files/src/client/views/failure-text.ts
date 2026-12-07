import type { messages } from '../../../i18n/messages.ts';
import type { ReadFailure } from '../models/read-failure.ts';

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
