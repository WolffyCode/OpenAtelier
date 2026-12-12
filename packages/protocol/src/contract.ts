import { z } from 'zod';
import type { DisplayText } from './display-text.ts';
import { RemoteError } from './errors.ts';
import { isPluginId } from './ids.ts';
import { RESERVED_PLUGIN_IDS, type PluginKind } from './plugin-kinds.ts';

/**
 * 调用的风险等级，按对应用里的东西（画布上的卡片和页签、文件、配置、对话）有什么影响定：`read` 不改这些，只动「怎么看」的
 * （切页签、滚动、展开收起、选中）也标 `read`，画布页签里的模型在只读窗口按它拦；`safe` 改东西但不会丢数据；`destructive`
 * 可能丢数据或打断正在跑的事；`privileged` 等于执行代码或改变信任关系（比如给 agent 发消息）。服务的方法、模型的命令按
 * 这一次调用本身的影响标；确认卡上换成三档，见 {@link confirmRiskOf}。
 */
export const RISKS = ['read', 'safe', 'destructive', 'privileged'] as const;

/** 调用的风险等级，见 {@link RISKS}。 */
export type Risk = (typeof RISKS)[number];

/** 确认卡上的风险只有三档（低、中、高）；口子说明书、源清单的能力直接写这三档。 */
export const CONFIRM_RISKS = ['low', 'mid', 'high'] as const;

/** 确认卡上的风险，见 {@link CONFIRM_RISKS}。 */
export type ConfirmRisk = (typeof CONFIRM_RISKS)[number];

// 契约四档换确认卡三档的唯一一张表（需求 0238）：改东西但不丢数据算中，可能丢数据、等于执行代码都算高
const CONFIRM_RISK_OF: Readonly<Record<Risk, ConfirmRisk>> = {
  read: 'low',
  safe: 'mid',
  destructive: 'high',
  privileged: 'high',
};

/** 契约里方法的风险在确认卡上算哪一档。 */
export function confirmRiskOf(risk: Risk): ConfirmRisk {
  return CONFIRM_RISK_OF[risk];
}

/** 契约、扩展点的版本：`大.小`，跟插件的版本号无关。 */
export const contractVersionSchema = z.string().regex(/^\d+\.\d+$/, '要写成 大.小，比如 1.0');

const VERSION_SEPARATOR = '.';

/**
 * 提供的契约版本够不够要的（设计第 5.2 节「够不够」）：大版本一样、小版本不低于要的。小版本只加不改，大版本变了就是不兼容。
 * 装时核依赖、推 `requires.plugins`、页面调 host 的服务都用这一份（需求 0241）。两个都要是 `大.小`。
 */
export function isContractVersionEnough(provided: string, wanted: string): boolean {
  const [providedMajor, providedMinor] = provided.split(VERSION_SEPARATOR).map(Number);
  const [wantedMajor, wantedMinor] = wanted.split(VERSION_SEPARATOR).map(Number);
  return providedMajor === wantedMajor && (providedMinor ?? 0) >= (wantedMinor ?? 0);
}

/** 一个方法的声明：入参、出参的 schema，风险等级，以及给开发者和以后的 agent 看的说明。 */
export interface RpcSpec<
  Input extends z.ZodType = z.ZodType,
  Output extends z.ZodType = z.ZodType,
> {
  readonly input: Input;
  readonly output: Output;
  readonly risk: Risk;
  readonly describe: string;
  /** 只给哪几种插件调；不写跟着服务的 `allow`。`[]` 是插件都调不到，只有内核自己调。 */
  readonly allow?: readonly PluginKind[];
  /** 「亲手点」：页面内核只在真的点击、按键里才发，不在就拒（需求 0238）。契约是唯一的名单。 */
  readonly requiresGesture?: true;
}

/**
 * 话题的序号由谁给：`host` 由 host 自己编号，重订一律回整份；`source` 由实现按来源给出 `epoch` 和 `seq`
 * （比如条目流用引擎的游标），实现按客户端带来的游标决定回整份还是只补缺的那段。
 */
export const TOPIC_SEQUENCES = ['host', 'source'] as const;

/** 话题的序号由谁给，见 {@link TOPIC_SEQUENCES}。 */
export type TopicSequence = (typeof TOPIC_SEQUENCES)[number];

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

/**
 * 一个服务的契约：服务名、版本（`大.小`）、只给哪几种插件用，和它的方法、话题。host 按它提供实现，客户端按它生成调用代理。
 * `allow` 不写是谁都能用；内核和系统插件的服务必须写（打包检查守着）。
 */
export interface ServiceContract<
  Name extends string = string,
  Methods extends RpcSpecs = RpcSpecs,
  Topics extends TopicSpecs = TopicSpecs,
> {
  readonly name: Name;
  readonly version: string;
  readonly allow?: readonly PluginKind[];
  /**
   * 给人看的名字（确认卡「要用的服务」那一行）。插件的服务写在产物清单的 `title` 里，契约上不写；内核的服务没有清单，写在这里
   * （登记进 `KERNEL_CONTRACTS` 时核）。
   */
  readonly title?: DisplayText;
  readonly methods: Methods;
  readonly topics: Topics;
}

/**
 * 契约里核调用方、找连接要的那部分：服务和方法的 `allow`、方法的风险和 `requiresGesture`、话题的序号来源。契约对象和产物清单里的
 * 契约描述（`ServiceContractDescription`）都合这个形状，页面门面、主机侧的服务中介都按它读，不各写一份（需求 0262）。
 */
export interface ServiceContractRules {
  readonly name: string;
  readonly version: string;
  readonly allow?: readonly PluginKind[] | undefined;
  readonly methods: Readonly<
    Record<
      string,
      {
        readonly risk: Risk;
        readonly allow?: readonly PluginKind[] | undefined;
        readonly requiresGesture?: true | undefined;
      }
    >
  >;
  readonly topics: Readonly<Record<string, { readonly sequence: TopicSequence }>>;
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
// 服务名、扩展点名 `/` 后面的短名用短横线写法，跟插件 id 一致（需求 0238）：主人定的口子名都是短横线
const SHORT_NAME_PATTERN = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
// 插件自己的服务名是 `<插件 id>/<短名>`；插件 id 里没有斜杠
const PLUGIN_SERVICE_SEPARATOR = '/';
// 线上名是 `<服务名>.<成员>`；成员名里没有点，服务名里的插件 id 有，所以按最后一个点拆
const WIRE_SEPARATOR = '.';

function assertName(kind: string, name: string): void {
  if (!NAME_PATTERN.test(name)) {
    throw new Error(`${kind}名 ${name} 要写成小驼峰（小写字母开头，只有字母和数字）`);
  }
}

/**
 * 服务名里的插件 id：插件自己的服务写成 `<插件 id>/<短名>`，返回前半；核心的老短名（`fs`）返回 undefined。
 * 不检查写法，写法用 {@link isServiceName}。
 */
export function pluginIdOfService(serviceName: string): string | undefined {
  const separator = serviceName.indexOf(PLUGIN_SERVICE_SEPARATOR);
  return separator < 0 ? undefined : serviceName.slice(0, separator);
}

/**
 * 是不是 `<插件 id>/<短名>` 的写法，短名是短横线写法（`openatelier.shell/app-update`）。服务名和扩展点名共用这一条；
 * 保留的插件 id `openatelier.shell` 也合这条（内核的服务、口子就这样写）。
 */
function isPluginScopedName(name: string): boolean {
  const pluginId = pluginIdOfService(name);
  if (pluginId === undefined) {
    return false;
  }
  const shortName = name.slice(pluginId.length + PLUGIN_SERVICE_SEPARATOR.length);
  return isPluginId(pluginId) && SHORT_NAME_PATTERN.test(shortName);
}

/**
 * 是不是服务名的写法：插件和内核的是 `<插件 id>/<短名>`（`alice.req-board/board`、`openatelier.shell/app-update`）；
 * 还没搬走的老短名是小驼峰（`fs`）。短名谁能提供由 host 认，协议只管写法。
 */
export function isServiceName(serviceName: string): boolean {
  if (pluginIdOfService(serviceName) === undefined) {
    return NAME_PATTERN.test(serviceName);
  }
  return isPluginScopedName(serviceName);
}

/** 是不是扩展点名的写法：只有 `<插件 id>/<短名>` 一种，跟服务名同一条规则。 */
export function isExtensionPointName(name: string): boolean {
  return isPluginScopedName(name);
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
 * @throws 服务名不合 {@link isServiceName}，版本不是 `大.小`，内核的服务没写 `allow`，方法名、话题名不是小驼峰，或者方法、话题没写说明时
 */
export function defineService<
  Name extends string,
  Methods extends RpcSpecs,
  Topics extends TopicSpecs,
>(
  name: Name,
  parts: {
    readonly version: string;
    readonly allow?: readonly PluginKind[];
    readonly title?: DisplayText;
    readonly methods: Methods;
    readonly topics: Topics;
  },
): ServiceContract<Name, Methods, Topics> {
  if (!isServiceName(name)) {
    throw new Error(
      `服务名 ${name} 要写成 <插件 id>/<短名>，短名用短横线写法（比如 openatelier.shell/app-update）；还没搬走的老短名是小驼峰（比如 fs）`,
    );
  }
  if (!contractVersionSchema.safeParse(parts.version).success) {
    throw new Error(`服务 ${name} 的版本 ${parts.version} 要写成 大.小，比如 1.0`);
  }
  // 内核的契约不经打包检查，「内核的服务必须写 allow」只能在这里守（需求 0238）
  const isKernelService = RESERVED_PLUGIN_IDS.includes(pluginIdOfService(name) ?? '');
  if (isKernelService && parts.allow === undefined) {
    throw new Error(`内核的服务 ${name} 要写 allow：只给哪几种插件用`);
  }
  for (const [methodName, spec] of Object.entries(parts.methods)) {
    assertName('方法', methodName);
    assertDescribed('方法', methodName, spec.describe);
  }
  for (const [topicName, spec] of Object.entries(parts.topics)) {
    assertName('话题', topicName);
    assertDescribed('话题', topicName, spec.describe);
  }
  return { name, ...parts };
}

/**
 * 方法或话题在线上的名字：`<服务名>.<名字>`，比如 `fs.stat`、`openatelier.shell/host.status`、
 * `alice.req-board/board.parse`。
 */
export function wireName(contract: Pick<ServiceContract, 'name'>, member: string): string {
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
