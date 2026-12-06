import {
  RemoteError,
  wireName,
  type HostId,
  type ServiceContract,
  type TopicSpec,
} from '@openatelier/protocol';
import type { ServiceProxy, TopicHandle, TopicListener } from '@openatelier/sdk';
import { z } from 'zod';
import type { HostConnection } from './host-connection.ts';
import type { TopicRequest } from './topic-subscriptions.ts';

function invalidInput(member: string, error: z.ZodError): RemoteError {
  return new RemoteError({
    code: 'INVALID_INPUT',
    message: `${member} 的入参不对：${error.message}`,
  });
}

function hostMissing(hostId: HostId): RemoteError {
  return new RemoteError({ code: 'UNAVAILABLE', message: `还没有连上 host ${hostId}` });
}

/** 代理怎么找到 host：按 hostId 找连接（调方法用），按 hostId 订话题（还没连上的先挂着）。 */
export interface HostRouter {
  connectionOf(hostId: HostId): HostConnection | undefined;
  watch<Spec extends TopicSpec>(
    hostId: HostId,
    request: TopicRequest<Spec>,
    listener: TopicListener<Spec>,
  ): TopicHandle;
}

/** 按契约生成调用代理。 */
export function createServiceProxy<Contract extends ServiceContract>(
  contract: Contract,
  router: HostRouter,
): ServiceProxy<Contract> {
  return {
    async call(method, request, options) {
      const member = wireName(contract, method);
      const methods: Contract['methods'] = contract.methods;
      const spec = methods[method];
      if (spec === undefined) {
        throw new Error(`${member} 不在契约里`);
      }
      const { hostId, ...input } = request;
      const parsedInput = z.safeParse(spec.input, input);
      if (!parsedInput.success) {
        throw invalidInput(member, parsedInput.error);
      }
      const connection = router.connectionOf(hostId);
      if (connection === undefined) {
        throw hostMissing(hostId);
      }
      const output = await connection.request({
        method: member,
        input: parsedInput.data,
        signal: options?.signal,
      });
      // 显式给出类型参数：直接传 spec.output 时 TypeScript 按约束推成 unknown，出参的类型就丢了
      const parsedOutput = z.safeParse<Contract['methods'][typeof method]['output']>(
        spec.output,
        output,
      );
      if (!parsedOutput.success) {
        throw new RemoteError({
          code: 'INTERNAL',
          message: `${member} 回的出参不合声明：${parsedOutput.error.message}`,
        });
      }
      return parsedOutput.data;
    },
    watch(topic, request, listener) {
      const member = wireName(contract, topic);
      const topics: Contract['topics'] = contract.topics;
      const spec = topics[topic];
      if (spec === undefined) {
        throw new Error(`${member} 不在契约里`);
      }
      const { hostId, resumeFrom, ...args } = request;
      const parsedArgs = z.safeParse(spec.args, args);
      if (!parsedArgs.success) {
        throw invalidInput(member, parsedArgs.error);
      }
      return router.watch(
        hostId,
        { service: contract.name, topic: member, spec, args: parsedArgs.data, cursor: resumeFrom },
        listener,
      );
    },
  };
}
