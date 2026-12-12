// 文件操作没做成时提示什么（需求 0047）
import { formatMessage } from '@openatelier/sdk';
import type { PickerText } from '../../../i18n/messages.ts';
import type { OperationFailure } from '../models/file-operations.ts';

const FAILURE_KEYS = {
  'not-found': 'failedNotFound',
  'permission-denied': 'failedPermission',
  invalid: 'failedInvalid',
  unavailable: 'failedUnavailable',
  failed: 'failedOther',
} as const satisfies Record<OperationFailure, keyof PickerText>;

/** `name` 这一项没做成的一句提示。 */
export function failureText(
  failure: { readonly reason: OperationFailure; readonly name: string },
  text: PickerText,
): string {
  return formatMessage(text[FAILURE_KEYS[failure.reason]], { name: failure.name });
}
