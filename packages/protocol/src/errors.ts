import { z } from 'zod';
import { jsonValueSchema, type JsonValue } from './json.ts';

/**
 * 协议的错误码：
 * `NOT_FOUND` 要的东西不存在；`CONFLICT` 跟现状冲突（比如请求已在别处处理）；`UNAVAILABLE` 服务暂时用不了
 * （启动中、崩了、断线时发不出去）；`INVALID_INPUT` 入参不合 schema；`PERMISSION_DENIED` 凭据不够；
 * `UNKNOWN_OUTCOME` 发出去了但不知道执行了没有，调用方先查状态再决定；`TIMEOUT` 超时；`CANCELED` 调用方用 `cancel` 帧
 * 取消了，实现照着停下了；`INTERNAL` host 自己出错。
 */
export const ERROR_CODES = [
  'NOT_FOUND',
  'CONFLICT',
  'UNAVAILABLE',
  'INVALID_INPUT',
  'PERMISSION_DENIED',
  'UNKNOWN_OUTCOME',
  'TIMEOUT',
  'CANCELED',
  'INTERNAL',
] as const;

/** 协议的错误码，见 {@link ERROR_CODES}。 */
export type ErrorCode = (typeof ERROR_CODES)[number];

/** 帧里的错误：错误码、给人看的说明、可选的结构化细节。 */
export const protocolErrorSchema = z.object({
  code: z.enum(ERROR_CODES),
  message: z.string(),
  details: jsonValueSchema.optional(),
});

/** 帧里的错误，见 {@link protocolErrorSchema}。 */
export type ProtocolError = z.output<typeof protocolErrorSchema>;

/**
 * 带错误码的异常。host 的服务实现抛它，host 原样转成回复里的错误；客户端收到错误的回复，再变回它抛给调用方。
 * 实现抛出别的异常时 host 回 `INTERNAL`，不把异常文字往外送。
 */
export class RemoteError extends Error {
  readonly code: ErrorCode;
  readonly details: JsonValue | undefined;

  constructor(error: ProtocolError, options?: { readonly cause?: unknown }) {
    super(error.message, options);
    this.name = 'RemoteError';
    this.code = error.code;
    this.details = error.details;
  }

  /** 转成帧里的错误。 */
  toProtocolError(): ProtocolError {
    if (this.details === undefined) {
      return { code: this.code, message: this.message };
    }
    return { code: this.code, message: this.message, details: this.details };
  }
}
