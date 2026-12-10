import { z } from 'zod';
import { RemoteError } from './errors.ts';
import { isPluginId } from './ids.ts';

/**
 * 调用的风险等级，按对应用里的东西（画布上的卡片和页签、文件、配置、对话）有什么影响定：`read` 不改这些，只动「怎么看」的
 * （切页签、滚动、展开收起、选中）也标 `read`，画布页签里的模型在只读窗口按它拦；`safe` 改东西但不会丢数据；`destructive`
 * 可能丢数据或打断正在跑的事；`privileged` 等于执行代码或改变信任关系（比如给 agent 发消息）。服务的方法、模型的命令按
 * 这一次调用本身的影响标；`sdk` 的 `PLUGIN_SERVICES`（插件能注入的服务表）也用这几个名字，那里说的是插件用了这个服务
 * 最多能做到什么，给安装确认页看，不拦命令。
 */
export type Risk = 'read' | 'safe' | 'destructive' | 'privileged';

/** 一个方法的声明：入参、出参的 schema，风险等级，以及给开发者和以后的 agent 看的说明。 */
export interface RpcSpec<
  Input extends z.ZodType = z.ZodType,
  Output extends z.ZodType = z.ZodType,
> {
  readonly input: Input;
  readonly output: Output;
  readonly risk: Risk;
  readonly describe: string;
}

/**
 * 话题的序号由谁给：`host` 由 host 自己编号，重订一律回整份；`source` 由实现按来源给出 `epoch` 和 `seq`
 * （比如条目流用引擎的游标），实现按客户端带来的游标决定回整份还是只补缺的那段。
 */
export type TopicSequence = 'host' | 'source';

/**
 * 一个话题的声明：订阅参数、开场数据（`sub.open` 的 `data`）、增量（`sub.event` 的 `data`）的 schema，
 * 序号来源和说明。开场是 `changes` 时，开场数据跟整份是同一个形状、只含游标之后的部分。
 */
export interface TopicSpec<
  Args extends z.ZodType = z.ZodType,
  Snapshot extends z.ZodType = z.ZodType,
  Event extends z.ZodType = z.ZodType,
> {
  readonly args: Args;
  readonly snapshot: Snapshot;
  readonly event: Event;
  readonly sequence: TopicSequence;
  readonly describe: string;
}

/** 一个服务的方法声明，键是方法名（小驼峰）。 */
export type RpcSpecs = Readonly<Record<string, RpcSpec>>;

/** 一个服务的话题声明，键是话题名（小驼峰）。 */
export type TopicSpecs = Readonly<Record<string, TopicSpec>>;

/** 一个服务的契约：服务名，和它的方法、话题。host 按它提供实现，客户端按它生成调用代理。 */
export interface ServiceContract<
  Name extends string = string,
  Methods extends RpcSpecs = RpcSpecs,
  Topics extends TopicSpecs = TopicSpecs,
> {
  readonly name: Name;
  readonly methods: Methods;
  readonly topics: Topics;
}

/** 调用方传的入参（schema 的输入类型：品牌 id 在这里是普通字符串）。 */
export type RpcInput<Spec extends RpcSpec> = z.input<Spec['input']>;

/** 调用方拿到的出参（schema 的输出类型）。 */
export type RpcOutput<Spec extends RpcSpec> = z.output<Spec['output']>;

/** 订阅参数（调用方传的）。 */
export type TopicArgs<Spec extends TopicSpec> = z.input<Spec['args']>;

/** 开场数据（订阅方拿到的）。 */
export type TopicSnapshot<Spec extends TopicSpec> = z.output<Spec['snapshot']>;

/** 一条增量（订阅方拿到的）。 */
export type TopicEvent<Spec extends TopicSpec> = z.output<Spec['event']>;

const NAME_PATTERN = /^[a-z][a-zA-Z0-9]*$/;
// 插件自己的服务名是 `<插件 id>/<小驼峰>`；插件 id 里没有斜杠
const PLUGIN_SERVICE_SEPARATOR = '/';
// 线上名是 `<服务名>.<成员>`；成员名里没有点，服务名里的插件 id 有，所以按最后一个点拆
const WIRE_SEPARATOR = '.';

function assertName(kind: string, name: string): void {
  if (!NAME_PATTERN.test(name)) {
    throw new Error(`${kind}名 ${name} 要写成小驼峰（小写字母开头，只有字母和数字）`);
  }
}

/**
 * 服务名里的插件 id：插件自己的服务写成 `<插件 id>/<小驼峰>`，返回前半；核心和出厂插件的短名（`agents`）返回 undefined。
 * 不检查写法，写法用 {@link isServiceName}。
 */
export function pluginIdOfService(serviceName: string): string | undefined {
  const separator = serviceName.indexOf(PLUGIN_SERVICE_SEPARATOR);
  return separator < 0 ? undefined : serviceName.slice(0, separator);
}

/**
 * 是不是服务名的写法：核心和出厂插件的短名是小驼峰（`agents`）；插件自己的是 `<插件 id>/<小驼峰>`
 * （`alice.req-board/board`）。短名谁能提供由 host 按出厂清单认，协议只管写法。
 */
export function isServiceName(serviceName: string): boolean {
  const pluginId = pluginIdOfService(serviceName);
  if (pluginId === undefined) {
    return NAME_PATTERN.test(serviceName);
  }
  const shortName = serviceName.slice(pluginId.length + PLUGIN_SERVICE_SEPARATOR.length);
  return isPluginId(pluginId) && NAME_PATTERN.test(shortName);
}

function assertDescribed(kind: string, name: string, describe: string): void {
  if (describe.trim() === '') {
    throw new Error(`${kind} ${name} 要写一句说明`);
  }
}

/** 没有字段的入参或出参（「不用给」「什么都不回」）：各服务共用这一份。 */
export const emptySchema = z.object({});

/** 声明一个方法；跟 {@link defineService} 一起用，单独存在没有意义。 */
export function defineRpc<Input extends z.ZodType, Output extends z.ZodType>(
  spec: RpcSpec<Input, Output>,
): RpcSpec<Input, Output> {
  return spec;
}

/** 声明一个话题；跟 {@link defineService} 一起用，单独存在没有意义。 */
export function defineTopic<
  Args extends z.ZodType,
  Snapshot extends z.ZodType,
  Event extends z.ZodType,
>(spec: TopicSpec<Args, Snapshot, Event>): TopicSpec<Args, Snapshot, Event> {
  return spec;
}

/**
 * 声明一个服务。方法和话题在线上的名字是 `<服务名>.<名字>`（见 {@link wireName}）。
 * @throws 服务名不合 {@link isServiceName}，方法名、话题名不是小驼峰，或者方法、话题没写说明时
 */
export function defineService<
  Name extends string,
  Methods extends RpcSpecs,
  Topics extends TopicSpecs,
>(
  name: Name,
  parts: { readonly methods: Methods; readonly topics: Topics },
): ServiceContract<Name, Methods, Topics> {
  if (!isServiceName(name)) {
    throw new Error(
      `服务名 ${name} 要写成小驼峰，插件自己的服务写成 <插件 id>/<小驼峰>（比如 alice.req-board/board）`,
    );
  }
  for (const [methodName, spec] of Object.entries(parts.methods)) {
    assertName('方法', methodName);
    assertDescribed('方法', methodName, spec.describe);
  }
  for (const [topicName, spec] of Object.entries(parts.topics)) {
    assertName('话题', topicName);
    assertDescribed('话题', topicName, spec.describe);
  }
  return { name, methods: parts.methods, topics: parts.topics };
}

/**
 * 方法或话题在线上的名字：`<服务名>.<名字>`，比如 `agents.create`、`agents.timeline`、
 * `alice.req-board/board.parse`。
 */
export function wireName(contract: ServiceContract, member: string): string {
  return `${contract.name}${WIRE_SEPARATOR}${member}`;
}

/**
 * 按方法的声明校验对面回的出参：调用方拿到的一定合声明。`member` 是线上名，写进错误里。
 * @throws {@link RemoteError}（`INTERNAL`）不合声明时：是对面实现的问题，调用方没法补救
 */
export function parseRpcOutput<Spec extends RpcSpec>(
  member: string,
  spec: Spec,
  output: unknown,
): RpcOutput<Spec> {
  // 显式给出类型参数：直接传 spec.output 时 TypeScript 按约束推成 unknown，出参的类型就丢了
  const parsed = z.safeParse<Spec['output']>(spec.output, output);
  if (!parsed.success) {
    throw new RemoteError({
      code: 'INTERNAL',
      message: `${member} 回的出参不合声明：${parsed.error.message}`,
    });
  }
  return parsed.data;
}

/** 把线上名拆回服务名和成员名（见 {@link wireName}）；不是 `<服务名>.<名字>` 的样子返回 undefined。 */
export function splitWireName(
  name: string,
): { readonly service: string; readonly member: string } | undefined {
  const separator = name.lastIndexOf(WIRE_SEPARATOR);
  const isSplittable = separator > 0 && separator < name.length - WIRE_SEPARATOR.length;
  if (!isSplittable) {
    return undefined;
  }
  return { service: name.slice(0, separator), member: name.slice(separator + 1) };
}
