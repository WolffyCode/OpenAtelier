import {
  RemoteError,
  wireName,
  type Cursor,
  type HostId,
  type RpcInput,
  type RpcOutput,
  type ServiceContract,
  type TopicArgs,
  type TopicSpec,
} from '@openatelier/protocol';
import type { CancelSignal } from '@openatelier/sdk';
import { z } from 'zod';
import type { HostConnection } from './host-connection.ts';
import type { TopicHandle, TopicListener, TopicRequest } from './topic-subscriptions.ts';

/** 客户端的每个调用都写明调哪台 host：调用代理的入参就是 host 的入参多一个 `hostId`。 */
export interface HostRef {
  readonly hostId: HostId;
}

/**
 * 入参加上 `hostId`。入参是空对象的方法和话题（比如 `host.status`、`agents.listProviders`），zod 给的输入类型是
 * `Record<string, never>`，直接跟 `HostRef` 交叉会让 `hostId` 也变成 `never`，所以这时只要 `hostId`。
 */
type WithHost<Input> = (Input extends Record<string, never> ? unknown : Input) & HostRef;

/** 调方法时可以带的：调用方不要结果了就取消的信号（比如换了目录，上一次列目录就不用了）。 */
export interface CallOptions {
  readonly signal?: CancelSignal | undefined;
}

/** 订阅时可以带的起始游标：不是话题的参数，带上时从这里续（比如对话看不见以后又看得见了）。 */
interface ResumeFrom {
  readonly resumeFrom?: Cursor | undefined;
}

type MethodName<Contract extends ServiceContract> = keyof Contract['methods'] & string;
type TopicName<Contract extends ServiceContract> = keyof Contract['topics'] & string;

/**
 * 按一个服务契约生成的调用代理。方法名、话题名、入参、出参的类型都来自契约；入参在发出前按声明校验，
 * 出参和推送的数据收到后按声明校验，不合声明的当作 host 出错（`INTERNAL`）。
 */
export interface ServiceProxy<Contract extends ServiceContract> {
  /**
   * 调一个方法。入参不合声明回 `INVALID_INPUT`（不发出去）；这台 host 没登记或不在线回 `UNAVAILABLE`；
   * 发出后断线回 `UNKNOWN_OUTCOME`；`options.signal` 取消时马上回 `CANCELED`，已经发出去的让 host 也停下（读会停，
   * 已经交出去的写照常做完，结果不再送回来）；host 回的错误原样抛出。都是 {@link RemoteError}。
   */
  call<Name extends MethodName<Contract>>(
    method: Name,
    input: WithHost<RpcInput<Contract['methods'][Name]>>,
    options?: CallOptions,
  ): Promise<RpcOutput<Contract['methods'][Name]>>;
  /**
   * 持久订阅一个话题：断线重连、`sub.reset`、序号接不上时自己带游标重订，订阅方只看到开场和增量。
   * 参数是话题的参数加 `hostId`，可以再带 `resumeFrom` 从一个游标续。还没有连接报过这个 hostId 时（比如刚启动、
   * 还没连上）先挂着，那台 host 连上了再订。
   * @throws {@link RemoteError} 参数不合声明（`INVALID_INPUT`）
   */
  watch<Name extends TopicName<Contract>>(
    topic: Name,
    args: WithHost<TopicArgs<Contract['topics'][Name]>> & ResumeFrom,
    listener: TopicListener<Contract['topics'][Name]>,
  ): TopicHandle;
}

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
