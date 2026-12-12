import {
  parseRpcOutput,
  RemoteError,
  wireName,
  type HostId,
  type ServiceContract,
  type TopicSpec,
} from '@openatelier/protocol';
import type { ServiceProxy, TopicHandle, TopicListener } from '@openatelier/sdk';
import type { HostConnection } from './host-connection.ts';
import type { TopicRequest } from './topic-subscriptions.ts';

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

/**
 * 按契约生成调用代理：只按 `hostId` 找连接、按线上名发。入参由提供方那一侧按契约校验（设计第 5.2 节，需求 0252），页面这一侧
 * 不再校验；出参按这份契约读成它声明的类型：插件门面拼的代理契约每一项都是 `z.unknown`，读了等于没校验，内核契约照旧核一遍。
 * 内核的 `hosts.proxy` 和插件的门面都走它。
 */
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
      const connection = router.connectionOf(hostId);
      if (connection === undefined) {
        throw hostMissing(hostId);
      }
      const output = await connection.request({
        method: member,
        input,
        signal: options?.signal,
      });
      return parseRpcOutput(member, spec, output);
    },
    watch(topic, request, listener) {
      const member = wireName(contract, topic);
      const topics: Contract['topics'] = contract.topics;
      const spec = topics[topic];
      if (spec === undefined) {
        throw new Error(`${member} 不在契约里`);
      }
      const { hostId, resumeFrom, ...args } = request;
      return router.watch(
        hostId,
        { service: contract.name, topic: member, spec, args, cursor: resumeFrom },
        listener,
      );
    },
  };
}
