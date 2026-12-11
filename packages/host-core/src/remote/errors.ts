import { RemoteError, type ProtocolError, type ServiceStatus } from '@openatelier/protocol';
import type { Logger } from 'cordis';
import type { z } from 'zod';
import { prettifyError } from 'zod';

const INTERNAL_MESSAGE = 'host 内部出错';

/** 实现自己出了错：客户端只拿到这一句，原因只进日志。 */
export const INTERNAL_ERROR: ProtocolError = { code: 'INTERNAL', message: INTERNAL_MESSAGE };

/** 入参、订阅参数不合 schema：说明里写哪个字段不对。 */
export function invalidInput(error: z.ZodError): ProtocolError {
  return { code: 'INVALID_INPUT', message: prettifyError(error) };
}

/** 服务暂时不能用；细节带上它现在处在哪种状态（已经撤掉的服务没有状态）。 */
export function unavailable(serviceName: string, status: ServiceStatus | undefined): ProtocolError {
  if (status === undefined) {
    return { code: 'UNAVAILABLE', message: `服务 ${serviceName} 现在不可用` };
  }
  return {
    code: 'UNAVAILABLE',
    message: `服务 ${serviceName} 现在不可用（${status.state}）`,
    details: { state: status.state },
  };
}

/** 异常的一句话说明：只要它的 message，不带调用栈。写进诊断、拼进给人看的原因时用它。 */
export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 异常写进日志的样子：有调用栈带调用栈，有 `cause` 接着写。cordis 的 logger 会把多出来的对象参数转成 JSON，
 * 异常转出来是 `{}`，所以先变成文字。
 */
export function describeError(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error);
  }
  const text = error.stack ?? `${error.name}: ${error.message}`;
  if (error.cause === undefined) {
    return text;
  }
  return `${text}\n原因：${describeError(error.cause)}`;
}

/**
 * 实现抛出来的异常转成帧里的错误：`RemoteError` 原样转，别的回 `INTERNAL`、异常只记日志，
 * 异常文字可能带着路径、密钥这类不该外送的东西。
 */
export function errorFromImplementation(
  error: unknown,
  report: { readonly logger: Logger; readonly what: string },
): ProtocolError {
  if (error instanceof RemoteError) {
    return error.toProtocolError();
  }
  report.logger.error('%s 出错：%s', report.what, describeError(error));
  return INTERNAL_ERROR;
}
