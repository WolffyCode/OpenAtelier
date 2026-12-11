import { join } from 'node:path';
import { isPluginId, isStateName, RemoteError } from '@openatelier/protocol';
import {
  isSameStateVersion,
  parseStateJson,
  parseStateValue,
  registerOnCaller,
  type PluginCaller,
  type StateDefinition,
  type StateStore,
  type StateUpdater,
  type z,
} from '@openatelier/sdk';
import { Service, type Context, type Fiber, type Logger } from 'cordis';
import { StateEntry } from './state-entry.ts';
import { STATE_FILES, stateFileOf, type StateFiles } from './state-files.ts';

/** 建 host 的状态服务要的东西。 */
export interface HostStateOptions {
  /** 数据目录（`OPENATELIER_HOME`）：状态在它下面的 `state/<插件 id>/<状态名>.json`。 */
  readonly home: string;
  /**
   * 按调用方的 fiber 认插件的唯一入口（插件服务的 `identityOf`），只在插件访问状态时才执行。必填：
   * 核心没有默认放行的口子，认不出调用方的一律拒。
   */
  readonly ownerOf: (fiber: Fiber) => PluginCaller | undefined;
  /** 换状态文件的读写，只给测试用。 */
  readonly files?: StateFiles;
}

/** 一份状态被撤掉时调：哪个插件的、哪个名字。 */
export type StateRemovalListener = (pluginId: string, name: string) => void;

const STATE_DIRECTORY_NAME = 'state';
const ID_SEPARATOR = '/';

function idOf(pluginId: string, name: string): string {
  return `${pluginId}${ID_SEPARATOR}${name}`;
}

function notFound(pluginId: string, name: string): RemoteError {
  return new RemoteError({
    code: 'NOT_FOUND',
    message: `插件 ${pluginId} 在这台 host 上没有状态 ${name}`,
  });
}

/**
 * host 的 `ctx.state`（需求 0110）：每个插件声明的状态一条，文件在 `$OPENATELIER_HOME/state/<插件 id>/<状态名>.json`。
 * 插件服务在插件该跑时 {@link HostStateService.register}、停用时撤掉；后台半经 `ctx.state` 读写，按调用方的 fiber 认插件。
 * host 停的时候 {@link HostStateService.close}。
 */
export class HostStateService extends Service implements StateStore {
  private readonly directory: string;
  private readonly files: StateFiles;
  private readonly ownerOf: (fiber: Fiber) => PluginCaller | undefined;
  private readonly logger: Logger;
  /** 键是 `<插件 id>/<状态名>`。 */
  private readonly entries = new Map<string, StateEntry>();
  private readonly removals = new Set<StateRemovalListener>();
  private isClosed = false;

  constructor(ctx: Context, options: HostStateOptions) {
    super(ctx, 'state');
    this.directory = join(options.home, STATE_DIRECTORY_NAME);
    this.files = options.files ?? STATE_FILES;
    this.ownerOf = options.ownerOf;
    this.logger = ctx.logger('state');
  }

  // 条目按「插件 + 名字」存，只记着存下的 JSON；给插件用的值由调用方拿来的那份声明解析，类型跟着声明走
  get<Schema extends z.ZodType>(state: StateDefinition<Schema>): z.output<Schema> {
    return parseStateJson(state, this.entryFor(state).snapshot().value);
  }

  watch(state: StateDefinition, listener: () => void): () => void {
    const entry = this.entryFor(state);
    return registerOnCaller(this.ctx, `ctx.state.watch(${entry.id})`, () =>
      entry.subscribe(listener),
    );
  }

  async update<Schema extends z.ZodType>(
    state: StateDefinition<Schema>,
    updater: StateUpdater<Schema>,
  ): Promise<void> {
    const entry = this.entryFor(state);
    const definition = entry.definition();
    await entry.change((current) =>
      parseStateValue(definition, updater(parseStateJson(state, current.value))),
    );
  }

  /**
   * 插件服务登记一个插件声明的状态：读出每一份的文件，读完才返回。返回撤销的函数：撤掉条目、通知 `changes` 的订阅方
   * reset，保留文件，等已经收下的改动写完。
   * @throws 这个插件的状态登记过了，或者服务已经关了时
   */
  async register(
    pluginId: string,
    states: readonly StateDefinition[],
  ): Promise<() => Promise<void>> {
    if (this.isClosed) {
      throw new Error('状态服务已经关了，不能再登记');
    }
    const registered = states.map((state) => this.admit(pluginId, state));
    await Promise.all(registered.map((entry) => entry.load()));
    for (const entry of registered) {
      this.entries.set(entry.id, entry);
    }
    return () => this.unregister(pluginId, registered);
  }

  /**
   * 一个插件的状态目录在哪（不管在不在）：插件仓移除、卸载插件时把它移进废纸篓（需求 0244），由这里说，不在别处拼状态的路径。
   * @throws 不是合规的插件 id 时
   */
  filesOf(pluginId: string): readonly string[] {
    if (!isPluginId(pluginId)) {
      throw new Error(`${pluginId} 不是插件 id`);
    }
    return [join(this.directory, pluginId)];
  }

  /** 一份状态被撤掉时通知协议层 reset；返回取消监听的函数。 */
  onRemoved(listener: StateRemovalListener): () => void {
    this.removals.add(listener);
    return () => {
      this.removals.delete(listener);
    };
  }

  /**
   * 协议服务按「插件 id + 状态名」找条目。
   * @throws `RemoteError`（`NOT_FOUND`）这个插件没声明这份状态，或者不该跑（没登记）时
   */
  entry(pluginId: string, name: string): StateEntry {
    const entry = this.entries.get(idOf(pluginId, name));
    if (entry === undefined) {
      throw notFound(pluginId, name);
    }
    return entry;
  }

  /** 不再收新的登记；等所有排着的改动写完。 */
  async close(): Promise<void> {
    this.isClosed = true;
    await Promise.all([...this.entries.values()].map((entry) => entry.settle()));
  }

  // 声明是插件代码交来的，登记这个边界上再查一遍写法：它们会拼进文件路径，是唯一的一道防线
  private assertAddressable(pluginId: string, state: StateDefinition): void {
    if (!isPluginId(pluginId)) {
      throw new Error(`插件 id ${pluginId} 不合写法，不能登记状态`);
    }
    if (!isStateName(state.name)) {
      throw new Error(`状态名 ${state.name} 不合写法，插件 ${pluginId} 不能登记它`);
    }
  }

  private admit(pluginId: string, state: StateDefinition): StateEntry {
    this.assertAddressable(pluginId, state);
    const id = idOf(pluginId, state.name);
    if (this.entries.has(id)) {
      throw new Error(`插件 ${pluginId} 的状态 ${state.name} 已经登记了`);
    }
    return new StateEntry({
      id,
      definition: state,
      file: stateFileOf(this.directory, pluginId, state.name),
      files: this.files,
      logger: this.logger,
    });
  }

  // 可以调多次：撤过的、已经被另一次登记换掉的，什么都不做
  private async unregister(pluginId: string, registered: readonly StateEntry[]): Promise<void> {
    const mine = registered.filter((entry) => this.entries.get(entry.id) === entry);
    for (const entry of mine) {
      this.entries.delete(entry.id);
    }
    for (const entry of mine) {
      this.removals.forEach((listener) => listener(pluginId, entry.name()));
    }
    await Promise.all(mine.map((entry) => entry.settle()));
  }

  // 认不出调用方（核心代码、测试里直接装的模块）就没有它的目录：不给自报插件 id 的口子
  private entryFor(state: StateDefinition): StateEntry {
    const pluginId = this.ownerOf(this.ctx.fiber)?.id;
    if (pluginId === undefined) {
      throw new RemoteError({
        code: 'PERMISSION_DENIED',
        message: `状态 ${state.name} 只有插件能读写：认不出调用方是哪个插件`,
      });
    }
    const entry = this.entry(pluginId, state.name);
    // 一个状态名在一个插件里只能有一份声明：另拿来一份版本不一样的，读按调用方的、写按登记的，对不上
    if (!isSameStateVersion(entry.definition(), state)) {
      throw new RemoteError({
        code: 'NOT_FOUND',
        message: `插件 ${pluginId} 的状态 ${state.name} 登记的是版本 ${entry.definition().version} 的声明，拿来的不是这个版本`,
      });
    }
    return entry;
  }
}
