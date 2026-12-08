import { RemoteError, type ErrorCode } from '@openatelier/protocol';
import { describe, expect, test } from 'vitest';
import { clipboardFailureOf } from './clipboard.ts';

function failureFor(code: ErrorCode) {
  return clipboardFailureOf(new RemoteError({ code, message: '写不进去' }));
}

describe('剪贴板写失败的原因（需求 0124）', () => {
  test('没有剪贴板、被浏览器拒绝：照原样', () => {
    expect(failureFor('UNAVAILABLE')).toBe('UNAVAILABLE');
    expect(failureFor('PERMISSION_DENIED')).toBe('PERMISSION_DENIED');
  });

  test('别的码一律算其他错误', () => {
    const others: ErrorCode[] = ['INTERNAL', 'TIMEOUT', 'NOT_FOUND', 'INVALID_INPUT'];
    expect(others.map(failureFor)).toEqual(others.map(() => 'INTERNAL'));
  });
});
