import { expect, test } from 'vitest';
import { protocolErrorSchema, RemoteError } from './errors.ts';

test('RemoteError 跟帧里的错误来回转换，细节原样保留', () => {
  const frameError = protocolErrorSchema.parse({
    code: 'CONFLICT',
    message: '已在别处处理',
    details: { by: 'b' },
  });
  const error = new RemoteError(frameError);
  expect(error).toBeInstanceOf(Error);
  expect(error.name).toBe('RemoteError');
  expect(error.code).toBe('CONFLICT');
  expect(error.toProtocolError()).toEqual(frameError);
});

test('没有细节时转回去也没有 details 这个键', () => {
  const error = new RemoteError({ code: 'NOT_FOUND', message: '没有这个对话' }, { cause: 'x' });
  expect(error.toProtocolError()).toEqual({ code: 'NOT_FOUND', message: '没有这个对话' });
  expect(error.cause).toBe('x');
});
