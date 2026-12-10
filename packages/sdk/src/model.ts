import type { Risk } from '@openatelier/protocol';
import type { Context } from 'cordis';
import type { z } from 'zod';
import type { BivariantFunction } from './bivariant.ts';
import { assertTypeId } from './type-id.ts';

/** 命令的可见性：`public` 别的卡片、插件也能调；`internal` 只有同一个插件自己的视图能调。 */
export type Visibility = 'public' | 'internal';

/** 一条命令的声明：输入输出的 schema、给人和 agent 看的说明、可见性和风险等级。 */
export interface CommandSpec<
  Input extends z.ZodType = z.ZodType,
  Output extends z.ZodType = z.ZodType,
> {
  readonly input: Input;
  readonly output: Output;
  /** 这条命令做什么，给开发者和以后的 agent 看，不显示在界面上。 */
  readonly describe: string;
  readonly visibility: Visibility;
  readonly risk: Risk;
  /**
   * 在用户这一次操作（点击、按键）里当场执行，不进命令队列（需求 0165），比如写系统剪贴板：浏览器只在这次操作带来的
   * 用户激活还算数时让写，激活只管几秒，前面排着一条几秒的命令就过期了。它不排在前面没跑完的命令后面，后面的命令也不等它；读到的是此刻的
   * 状态，所以要对着哪一项（比如右键的是哪一行）由视图在入参里交，不靠前面还排着的命令改出来。视图在用户操作的处理里
   * 同步调；实现在第一个 `await` 之前发起那件事，之后只记失败提示，不再等后台、改别的状态（会跟队列里的命令乱序）。
   * 它不是权限：只接受本人亲手操作的命令是另一回事（技术方案第 9.4 节的 `userGestureOnly`，还没做）。
   */
  readonly runsInGesture?: true;
}

/** 一个模型的全部命令声明，键是命令名（动词开头的小驼峰）。 */
export type CommandSpecs = Readonly<Record<string, CommandSpec>>;

/**
 * 命令的取消信号：模型实例销毁时取消还在执行的命令。核心代码要能在没有 DOM 的环境里跑，
 * 所以不用 DOM 的 `AbortSignal`。
 */
export interface CancelSignal {
  readonly isCancelled: boolean;
  /** 取消时调 `listener`；已经取消了就马上调。返回不再监听的函数。 */
  onCancel(listener: () => void): () => void;
}

/** 命令实现（以及模型的 `start`）拿到的上下文：读写这个模型实例的状态，以及实例销毁时会被取消的信号。 */
export interface CommandContext<State> {
  readonly getState: BivariantFunction<[], State>;
  /** 换成新的状态；跟当前状态是同一个对象时什么都不做，不通知订阅者。 */
  readonly setState: BivariantFunction<[next: State], void>;
  readonly signal: CancelSignal;
}

/** 各条命令的实现：输入已经按 schema 校验过，返回值就是命令的输出。 */
export type CommandImplementations<State, Specs extends CommandSpecs> = {
  readonly [Name in keyof Specs]: BivariantFunction<
    [input: z.output<Specs[Name]['input']>, context: CommandContext<State>],
    z.input<Specs[Name]['output']> | Promise<z.input<Specs[Name]['output']>>
  >;
};

/** `create` 返回的模型实例：初始状态、命令的实现，以及建好、暂停、恢复、销毁时要做的事。 */
export interface ModelParts<State, Specs extends CommandSpecs, Persisted = unknown> {
  readonly state: State;
  readonly commands: CommandImplementations<State, Specs>;
  /**
   * 从状态里取出要存下来的那部分，结果再按模型的 `persisted` 校验。模型声明了 `persisted` 就必须有。
   * 状态变化后约 300 毫秒框架调一次；抛错这次不写，页签上标一个小提示，下次状态变化再试。
   */
  readonly snapshot?: BivariantFunction<[state: State], Persisted>;
  /**
   * 实例建好后马上调一次，交给它 `self`（跟命令拿到的上下文一样）：不经命令的状态变化在这里接，比如订阅共享对话数据、
   * 连接状态的推送，回调里 `self.setState`。`self.signal` 在实例销毁时取消，订阅挂在它上面放下。抛错时实例建不起来。
   */
  readonly start?: BivariantFunction<[self: CommandContext<State>], void>;
  /** 恢复：卡片回到视口内、切成当前页签、所在画布切回前台时调用，在这里拿起订阅。 */
  readonly activate?: () => void;
  /** 暂停：视口外、不是当前页签、所在画布被切走时调用，在这里放下订阅；状态留在内存里。 */
  readonly deactivate?: () => void;
  /** 销毁：页签关掉、画布删掉时调用。 */
  readonly dispose?: () => void;
}

/** 一种模型的定义，见 {@link defineModel}。 */
export interface ModelDefinition<
  State = unknown,
  Specs extends CommandSpecs = CommandSpecs,
  Params extends z.ZodType = z.ZodType,
  Persisted extends z.ZodType = z.ZodType,
> {
  /** 模型类型 id，`<插件 id>/<名字>`；组件的 id 就是它的模型类型。 */
  readonly type: string;
  /** 打开时的参数的 schema；参数要能序列化。 */
  readonly params: Params;
  readonly commands: Specs;
  /**
   * 这个实例正在显示的是哪个东西，跟 `params` 同一个 schema。能被打开的组件（`accepts` 非空）必须实现：
   * 打开同一个东西时外壳靠它找到已经开着的页签，切过去而不是再开一个。出错时当作「不是同一个东西」。
   */
  readonly identity?: BivariantFunction<[state: State], z.input<Params>>;
  /**
   * 要存下来的那部分内容的 schema，结果要能存成 JSON。不写就不存：页签每次打开都从初始状态开始。
   * 跟 `persistedVersion` 一起写。
   */
  readonly persisted?: Persisted | undefined;
  /** 存下来的内容的版本，从 1 开始的整数；改了 `persisted` 的结构就加一，并在 `migrate` 里把旧的升上来。 */
  readonly persistedVersion?: number | undefined;
  /**
   * 把 `fromVersion` 版的内容变成当前版本，返回值再按 `persisted` 校验。抛错、或者没写 `migrate`
   * 却读到了旧版本，都按「迁移失败」处理：原数据另外留一份，这一个页签回到初始状态，别的页签不受影响。
   */
  readonly migrate?: ((raw: unknown, fromVersion: number) => unknown) | undefined;
  /**
   * 按参数建一个模型实例。`persisted` 是读出来、校验和迁移过的内容；新页签、或者模型不存内容时是
   * `undefined`。抛错时框架只让这一个页签显示「内容出错了」。
   */
  create(
    ctx: Context,
    params: z.output<Params>,
    persisted: z.output<Persisted> | undefined,
  ): ModelParts<State, Specs, z.input<Persisted>>;
}

const FIRST_PERSISTED_VERSION = 1;

function assertPersistence(definition: ModelDefinition): void {
  const hasSchema = definition.persisted !== undefined;
  const version = definition.persistedVersion;
  if (hasSchema !== (version !== undefined)) {
    throw new Error(`模型 ${definition.type} 的 persisted 和 persistedVersion 要一起写`);
  }
  const isVersionValid =
    version === undefined || (Number.isInteger(version) && version >= FIRST_PERSISTED_VERSION);
  if (!isVersionValid) {
    throw new Error(`模型 ${definition.type} 的 persistedVersion 要是从 1 开始的整数`);
  }
  if (!hasSchema && definition.migrate !== undefined) {
    throw new Error(`模型 ${definition.type} 不存内容，用不到 migrate`);
  }
}

/**
 * 定义一种模型：状态和命令。模型不依赖 React、不碰 DOM，用户的每个操作都是它的一条命令。
 * 要存下来的内容用 `persisted`、`persistedVersion`、`migrate` 声明，由 `create` 返回的 `snapshot` 取出。
 *
 * `create` 的参数要写类型注解（`create(ctx: Context, params: Params, persisted: Saved | undefined)`）：
 * 不写的话，TypeScript 推不出状态的类型，命令实现里的 `getState()` 会变成 `unknown`。
 * @throws 类型 id 写法不对；`persisted` 和 `persistedVersion` 没有一起写、版本不是从 1 开始的整数；
 *   不存内容却写了 `migrate` 时
 */
export function defineModel<
  State,
  const Specs extends CommandSpecs,
  Params extends z.ZodType,
  Persisted extends z.ZodType = z.ZodType,
>(
  definition: ModelDefinition<State, Specs, Params, Persisted>,
): ModelDefinition<State, Specs, Params, Persisted> {
  assertTypeId(definition.type, '模型');
  assertPersistence(definition);
  return definition;
}

/** 视图和外壳拿到的模型句柄：读状态、订阅变化、调命令。 */
export interface ModelHandle<State = unknown, Specs extends CommandSpecs = CommandSpecs> {
  /** 模型实例的 id；页签的模型就用页签的 id。 */
  readonly id: string;
  readonly type: string;
  /** 当前状态，不可变；状态没变时返回同一个对象。 */
  getState(): State;
  /** 状态变了就调 `listener`；返回取消订阅的函数。 */
  subscribe(listener: () => void): () => void;
  /**
   * 调一条命令。同一个实例的命令按顺序执行；标了 `runsInGesture` 的当场执行，不排队。
   * @throws（Promise 失败）命令不存在、输入或输出不合 schema、命令本身出错、实例已经销毁时
   */
  dispatch<Name extends keyof Specs & string>(
    name: Name,
    input: z.input<Specs[Name]['input']>,
  ): Promise<z.output<Specs[Name]['output']>>;
}

/** 某种模型定义对应的模型句柄类型。 */
export type ModelHandleOf<Definition> =
  Definition extends ModelDefinition<infer State, infer Specs> ? ModelHandle<State, Specs> : never;
