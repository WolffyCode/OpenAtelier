import type {
  CancelSignal,
  CommandContext,
  CommandImplementations,
  CommandSpecs,
  ModelDefinition,
  ModelHandle,
  ModelParts,
} from '@openatelier/sdk';
import type { Context } from 'cordis';
import type { z } from 'zod';

/** 运行中的模型实例：在句柄之外，外壳还能暂停、恢复、销毁它，并在它下面挂子模型。 */
export interface ModelInstance<
  State = unknown,
  Specs extends CommandSpecs = CommandSpecs,
> extends ModelHandle<State, Specs> {
  readonly isActive: boolean;
  /** 这个实例的 cordis 上下文；子模型（比如画布里页签的模型）挂在它下面，随它一起销毁。 */
  readonly context: Context;
  /** 恢复：调模型的 `activate()`。已经是活动的就什么都不做；模型自己出错只记日志。 */
  activate(): void;
  /** 暂停：调模型的 `deactivate()`。已经暂停了就什么都不做；模型自己出错只记日志。 */
  deactivate(): void;
  /** 销毁：取消还在执行的命令，调模型的 `dispose()`，连同挂在下面的子模型一起销毁。 */
  dispose(): Promise<void>;
  /**
   * 取出要存下来的那部分：调模型的 `snapshot`，结果按模型的 `persisted` 校验；模型不存内容时返回 `undefined`。
   * @throws 模型的 `snapshot` 抛错，或者结果不合 `persisted` 时
   */
  snapshot(): unknown;
}

/** 只读时被拒掉的命令抛的错：只读时只有 `risk` 是 `read` 的命令能执行。 */
export class ReadOnlyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ReadOnlyError';
  }
}

/** {@link createModelInstance} 的参数。 */
export interface ModelInstanceOptions<State, Specs extends CommandSpecs> {
  /** 挂在哪个上下文下面：画布模型挂在根上，页签模型挂在它所在画布的模型下面。 */
  readonly parent: Context;
  readonly id: string;
  readonly definition: ModelDefinition<State, Specs>;
  /** 打开时的参数，按模型的 `params` schema 校验。 */
  readonly params: unknown;
  /** 读出来、校验和迁移过的内容，交给模型的 `create`；新页签、模型不存内容时不给。 */
  readonly persisted?: unknown;
  /** 现在是不是只读；只读时 `risk` 不是 `read` 的命令都被拒掉。不给就一直能改。 */
  readonly isReadOnly?: (() => boolean) | undefined;
  /**
   * 只读时照常执行的命令名：只改这个页面看到的东西、不动存下来的内容的那些（滚动、切画布、放大），
   * 以及只读页自己用来刷新的那些。
   */
  readonly readOnlyAllowed?: ReadonlySet<string> | undefined;
}

class Cancellation implements CancelSignal {
  isCancelled = false;
  private readonly listeners = new Set<() => void>();

  onCancel(listener: () => void): () => void {
    if (this.isCancelled) {
      listener();
      return () => undefined;
    }
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  cancel(): void {
    this.isCancelled = true;
    this.listeners.forEach((listener) => listener());
    this.listeners.clear();
  }
}

// 错误已经经命令自己的 Promise 交给了调用方；排队链只关心「上一条结束了」，不关心结果
function continueQueue(): void {}

class RunningModel<State, Specs extends CommandSpecs> implements ModelInstance<State, Specs> {
  isActive = false;
  readonly id: string;
  readonly type: string;
  private state: State;
  private isDisposed = false;
  private queueTail: Promise<void> = Promise.resolve();
  private readonly listeners = new Set<() => void>();
  private readonly cancellation = new Cancellation();
  private readonly commandContext: CommandContext<State>;
  readonly context: Context;
  private readonly definition: ModelDefinition<State, Specs>;
  private readonly parts: ModelParts<State, Specs>;
  private readonly isReadOnly: () => boolean;
  private readonly readOnlyAllowed: ReadonlySet<string>;

  constructor(
    context: Context,
    definition: ModelDefinition<State, Specs>,
    options: {
      parts: ModelParts<State, Specs>;
      isReadOnly: () => boolean;
      readOnlyAllowed: ReadonlySet<string>;
    },
  ) {
    const { parts } = options;
    this.context = context;
    this.definition = definition;
    this.parts = parts;
    this.isReadOnly = options.isReadOnly;
    this.readOnlyAllowed = options.readOnlyAllowed;
    this.id = context.fiber.name;
    this.type = definition.type;
    this.state = parts.state;
    this.commandContext = {
      getState: () => this.state,
      setState: (next) => this.replaceState(next),
      signal: this.cancellation,
    };
  }

  getState(): State {
    return this.state;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  // 重载：对外按命令名给出准确的输入输出类型；实现里命令表是擦掉了具体类型的，输出已经按 schema 解析过
  dispatch<Name extends keyof Specs & string>(
    name: Name,
    input: z.input<Specs[Name]['input']>,
  ): Promise<z.output<Specs[Name]['output']>>;
  dispatch(name: string, input: unknown): Promise<unknown> {
    const result = this.queueTail.then(() => this.runCommand(name, input));
    this.queueTail = result.then(continueQueue, continueQueue);
    return result;
  }

  activate(): void {
    if (this.isActive || this.isDisposed) {
      return;
    }
    this.isActive = true;
    this.callHook('activate', this.parts.activate);
  }

  deactivate(): void {
    if (!this.isActive || this.isDisposed) {
      return;
    }
    this.isActive = false;
    this.callHook('deactivate', this.parts.deactivate);
  }

  async dispose(): Promise<void> {
    await this.context.fiber.dispose();
  }

  snapshot(): unknown {
    const { persisted } = this.definition;
    const { snapshot } = this.parts;
    if (persisted === undefined || snapshot === undefined) {
      return undefined;
    }
    return persisted.parse(snapshot(this.state));
  }

  /** 由 fiber 销毁时调用：先取消命令，再交给模型清理。 */
  tearDown(): void {
    if (this.isDisposed) {
      return;
    }
    this.isDisposed = true;
    this.isActive = false;
    this.cancellation.cancel();
    this.listeners.clear();
    this.callHook('dispose', this.parts.dispose);
  }

  private async runCommand(name: string, input: unknown): Promise<unknown> {
    if (this.isDisposed) {
      throw new Error(`模型 ${this.id} 已经销毁，命令 ${name} 不再执行`);
    }
    const commandSpecs: CommandSpecs = this.definition.commands;
    const implementations: CommandImplementations<State, CommandSpecs> = this.parts.commands;
    const spec = commandSpecs[name];
    const implementation = implementations[name];
    if (spec === undefined || implementation === undefined) {
      throw new Error(`模型 ${this.type} 没有命令 ${name}`);
    }
    const isBlocked = spec.risk !== 'read' && !this.readOnlyAllowed.has(name);
    if (isBlocked && this.isReadOnly()) {
      throw new ReadOnlyError(`现在是只读的，命令 ${name} 不执行`);
    }
    const output: unknown = await implementation(spec.input.parse(input), this.commandContext);
    return spec.output.parse(output);
  }

  private replaceState(next: State): void {
    if (this.isDisposed || Object.is(next, this.state)) {
      return;
    }
    this.state = next;
    this.listeners.forEach((listener) => listener());
  }

  private callHook(hookName: string, hook: (() => void) | undefined): void {
    try {
      hook?.();
    } catch (error) {
      this.context.logger('model').error(`模型 ${this.id} 的 ${hookName}() 出错了`, error);
    }
  }
}

/**
 * 按定义建一个模型实例，挂在 `parent` 下面一个新的 cordis fiber 上。参数先按 schema 校验，
 * 再调模型的 `create`。
 * @throws（Promise 失败）参数不合 schema，或者模型的 `create` 抛错时；这时 fiber 已经撤掉
 */
export function createModelInstance<State, Specs extends CommandSpecs>(
  options: ModelInstanceOptions<State, Specs>,
): Promise<ModelInstance<State, Specs>> {
  const { parent, id, definition, params } = options;
  const isReadOnly = options.isReadOnly ?? (() => false);
  const readOnlyAllowed = options.readOnlyAllowed ?? new Set<string>();
  return new Promise((resolve, reject) => {
    const fiber = parent.plugin({
      name: id,
      apply(context: Context) {
        try {
          const parsedParams: unknown = definition.params.parse(params);
          const parts = definition.create(context, parsedParams, options.persisted);
          if (definition.persisted !== undefined && parts.snapshot === undefined) {
            throw new Error(`模型 ${definition.type} 声明了 persisted，create 却没有返回 snapshot`);
          }
          const model = new RunningModel(context, definition, {
            parts,
            isReadOnly,
            readOnlyAllowed,
          });
          context.effect(() => () => model.tearDown(), 'model');
          resolve(model);
        } catch (error) {
          reject(new Error(`模型 ${definition.type}（${id}）建不起来`, { cause: error }));
          // 建失败的实例不留在 fiber 树上；撤掉它的 Promise 只在这里等，失败了也没有别的可做
          void fiber.dispose();
        }
      },
    });
  });
}

/** 某种模型定义对应的运行中实例类型。 */
export type ModelInstanceOf<Definition> =
  Definition extends ModelDefinition<infer State, infer Specs>
    ? ModelInstance<State, Specs>
    : never;
