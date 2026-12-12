import { isServiceOnline, type Result } from '@openatelier/protocol';
import type { CallContext } from '@openatelier/sdk';
import type { Logger } from 'cordis';
import { prettifyError } from 'zod';
import { errorFromImplementation, INTERNAL_ERROR, invalidInput, unavailable } from './errors.ts';
import type { RemoteHub } from './remote-hub.ts';

/** 一次方法调用：线上名、入参，和谁在调、往哪记日志。 */
export interface MethodCall {
  readonly method: string;
  readonly input: unknown;
  readonly call: CallContext;
  readonly logger: Logger;
}

/**
 * 处理一个 `req`：查服务可不可用 → 找方法 → 按入参 schema 校验 → 交给实现 → 按出参 schema 校验。
 * 不抛错，所有结果都变成 `res` 里的 `result`。
 */
export async function callMethod(hub: RemoteHub, request: MethodCall): Promise<Result> {
  const { method, logger } = request;
  const notFound = {
    ok: false,
    error: { code: 'NOT_FOUND', message: `没有方法 ${method}` },
  } as const;
  // 插件服务的门面槽常驻服务表：提供方没在跑时先回不可用，不回「没有这个方法」
  const service = hub.serviceOfMember(method);
  if (service === undefined) {
    return notFound;
  }
  if (!isServiceOnline(service.status)) {
    return { ok: false, error: unavailable(service.name, service.status) };
  }
  const target = hub.findMethod(method);
  if (target === undefined) {
    return notFound;
  }
  const input = target.spec.input.safeParse(request.input);
  if (!input.success) {
    return { ok: false, error: invalidInput(input.error) };
  }
  let output: unknown;
  try {
    output = await target.implementation(input.data, request.call);
  } catch (error) {
    // 取消之后实现抛什么都算它照着停下了
    if (request.call.signal.isCancelled) {
      return { ok: false, error: { code: 'CANCELED', message: `${method} 已取消` } };
    }
    return { ok: false, error: errorFromImplementation(error, { logger, what: method }) };
  }
  const parsedOutput = target.spec.output.safeParse(output);
  if (!parsedOutput.success) {
    logger.error('%s 的出参不合 schema：%s', method, prettifyError(parsedOutput.error));
    return { ok: false, error: INTERNAL_ERROR };
  }
  return { ok: true, output: parsedOutput.data };
}
