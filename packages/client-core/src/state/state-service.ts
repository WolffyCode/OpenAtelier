import {
  RemoteError,
  stateContract,
  type HostId,
  type JsonValue,
  type StateSnapshot,
} from '@openatelier/protocol';
import {
  isSameState,
  parseStateJson,
  parseStateValue,
  readStateValue,
  readStoredState,
  storedStateSchema,
  type HostConnections,
  type ServiceProxy,
  type StateDefinition,
  type StateStore,
  type StateUpdate,
  type TopicHandle,
  type z,
} from '@openatelier/sdk';
import { Service, type Context } from 'cordis';
import type { PluginRoster } from '../plugins/plugin-roster.ts';

/**
 * 留在本地缓存里的一份：写它的时候声明的版本，和值。不存 revision——`expectedRevision` 只能来自这次连接里 host 给的
 * 快照，不然重启前留下的旧缓存能带着对得上的 revision 盖掉新值。
 */
export const cachedStateSchema = storedStateSchema.omit({ revision: true });

/** 留在本地缓存里的一份，见 {@link cachedStateSchema}。 */
export type CachedState = z.output<typeof cachedStateSchema>;

/**
 * 上次从 host 拿到的状态在本地留的一份（需求 0110）：`get` 要同步读，所以是同步的接口。按 host、插件、状态名分开存，
 * 另外记着上次跟着的本机 host。存不了、读不到都不能抛错，当没留过。
 */
export interface StateCache {
  /** 上次跟着的本机 host；没记过时是 `undefined`。 */
  lastHostId(): HostId | undefined;
  setLastHostId(hostId: HostId): void;
  /** 读留着的那份（{@link CachedState} 的样子）；没有时是 `undefined`。内容不用校验，由状态服务按声明查。 */
  read(key: StateCacheKey): unknown;
  write(key: StateCacheKey, record: CachedState): void;
}

/** 缓存里的一个位置：哪台 host、哪个插件的哪一份状态。 */
export interface StateCacheKey {
  readonly hostId: HostId;
  readonly pluginId: string;
  readonly name: string;
}

/** {@link StateService} 要用的东西。 */
export interface StateServiceOptions {
  /** 跟登记表、加载器共用的插件身份表：按调用方的 fiber 认它属于哪个插件。 */
  readonly roster: PluginRoster;
  readonly hosts: HostConnections;
  readonly cache: StateCache;
}

/** 手里的一份：存着的 JSON，和这次连接里 host 给的 revision（还没拿到时是 `undefined`）。 */
interface Held {
  readonly value: JsonValue;
  readonly revision: number | undefined;
}

/** updater：拿到现在的值，交回新的值。 */
type StateUpdater<Schema extends z.ZodType> = (current: z.output<Schema>) => StateUpdate<Schema>;

/** 协议请求里指明是哪一份。 */
interface StateRef {
  readonly hostId: HostId;
  readonly plugin: string;
  readonly name: string;
}

/** 一次 `update` 请求。 */
interface StateUpdateRequest extends StateRef {
  readonly value: JsonValue;
  readonly expectedRevision: number;
}

/** 用到了的一份状态。 */
interface Entry {
  /** `<插件 id>/<状态名>`。 */
  readonly id: string;
  readonly pluginId: string;
  /** 这一份按哪份声明读：插件第一次用它时拿来的那份。 */
  readonly definition: StateDefinition;
  held: Held;
  readonly listeners: Set<() => void>;
  subscription: TopicHandle | undefined;
}

// 冲突之后重跑 updater 的次数：第一次发出不算
const MAX_UPDATER_RERUNS = 3;
const ID_SEPARATOR = '/';
const ERROR_CODE_CONFLICT = 'CONFLICT';
const ERROR_CODE_NOT_FOUND = 'NOT_FOUND';
const ONLINE = 'online';

const ignoreWarning = (): void => undefined;

// 缓存里留的要不要用：声明的版本一样才用，不一样（插件升级了）当没留过
function cachedValueOf(definition: StateDefinition, cached: unknown): JsonValue | undefined {
  const record = cachedStateSchema.safeParse(cached);
  return record.success && record.data.version === definition.version
    ? record.data.value
    : undefined;
}

/**
 * 发一次 `update`：成了回新的 revision；host 说跟别人对不上（`CONFLICT`）回 `undefined`，调用方取最新的重算；
 * 别的错原样抛。
 */
async function sendUpdate(
  remote: ServiceProxy<typeof stateContract>,
  request: StateUpdateRequest,
): Promise<number | undefined> {
  try {
    const { revision } = await remote.call('update', request);
    return revision;
  } catch (error) {
    const isConflict = error instanceof RemoteError && error.code === ERROR_CODE_CONFLICT;
    if (!isConflict) {
      throw error;
    }
    return undefined;
  }
}

/**
 * 客户端的 `ctx.state`（需求 0110）：跟着本机 host，用到哪一份建哪一条、订哪一条。刚打开页面先给上次留在本地的值；
 * 连上以后以 host 的为准、留一份在本地；断开的期间 `get` 还是上次的值，`update` 回 `UNAVAILABLE`。
 * `expectedRevision` 只来自现在这条连接里 host 给的快照：断开一次就丢掉，重连以后先向 host 要现在的样子。
 * 归哪个插件由框架按调用方的 fiber 认（{@link PluginRoster.identityOf}），填进协议请求。
 */
export class StateService extends Service implements StateStore {
  private readonly hosts: HostConnections;
  private readonly roster: PluginRoster;
  private readonly cache: StateCache;
  private readonly remote: ServiceProxy<typeof stateContract>;
  private readonly entries = new Map<string, Entry>();
  /** 现在跟着的本机 host；还没连上过、撤掉了时是 `null`。 */
  private followedHostId: HostId | null = null;
  private readonly warn: (message: string) => void;
  private readonly reportError: (message: string, error: unknown) => void;

  constructor(ctx: Context, options: StateServiceOptions) {
    super(ctx, 'state');
    this.hosts = options.hosts;
    this.roster = options.roster;
    this.cache = options.cache;
    this.remote = options.hosts.proxy(stateContract);
    // 日志记在建这个服务的上下文上：调用方的插件可能已经卸掉了
    const logger = ctx.logger('state');
    this.warn = (message: string) => logger.warn('%s', message);
    this.reportError = (message: string, error: unknown) => logger.error(message, error);
    ctx.effect(() => {
      const stopFollowing = this.hosts.subscribe(() => this.followLocalHost());
      return () => {
        stopFollowing();
        this.entries.forEach((entry) => this.closeSubscription(entry));
      };
    }, 'ctx.state');
    this.followLocalHost();
  }

  get<Schema extends z.ZodType>(state: StateDefinition<Schema>): z.output<Schema> {
    return parseStateJson(state, this.entryFor(state).held.value);
  }

  watch(state: StateDefinition, listener: () => void): () => void {
    const entry = this.entryFor(state);
    this.ensureSubscribed(entry);
    const cancel = this.ctx.effect(
      () => this.listen(entry, listener),
      `ctx.state.watch(${entry.id})`,
    );
    return () => {
      void cancel();
    };
  }

  /** 在这一份上登记一个监听，交回取消的函数。 */
  private listen(entry: Entry, listener: () => void): () => void {
    entry.listeners.add(listener);
    return () => {
      entry.listeners.delete(listener);
    };
  }

  async update<Schema extends z.ZodType>(
    state: StateDefinition<Schema>,
    updater: StateUpdater<Schema>,
  ): Promise<void> {
    const entry = this.entryFor(state);
    const hostId = this.followedHostId;
    // 不在线就当场回绝，不让连接层把请求攒着等重连：离线的写不积压
    if (hostId === null || !this.isLocalOnline()) {
      throw new RemoteError({ code: 'UNAVAILABLE', message: '本机的后台没连上，状态改不了' });
    }
    this.ensureSubscribed(entry);
    const ref: StateRef = { hostId, plugin: entry.pluginId, name: entry.definition.name };
    let latest = await this.latestOf(entry, ref);
    for (let reruns = 0; ; reruns += 1) {
      const value = parseStateValue(entry.definition, updater(parseStateJson(state, latest.value)));
      const revision = await sendUpdate(this.remote, {
        ...ref,
        value,
        expectedRevision: latest.revision,
      });
      if (revision !== undefined) {
        this.accept(entry, { value, revision });
        return;
      }
      const canRerun = reruns < MAX_UPDATER_RERUNS;
      if (!canRerun) {
        throw new RemoteError({
          code: ERROR_CODE_CONFLICT,
          message: `状态 ${entry.id} 重算了 ${MAX_UPDATER_RERUNS} 次还是跟别的窗口对不上`,
        });
      }
      await this.refresh(entry, ref);
      latest = this.currentOf(entry);
    }
  }

  // 认不出调用方就没有它的目录：不给自报插件 id 的口子
  private entryFor(state: StateDefinition): Entry {
    const pluginId = this.roster.identityOf(this.ctx.fiber)?.manifest.id;
    if (pluginId === undefined) {
      throw new RemoteError({
        code: 'PERMISSION_DENIED',
        message: `状态 ${state.name} 只有插件能读写：认不出调用方是哪个插件`,
      });
    }
    const id = `${pluginId}${ID_SEPARATOR}${state.name}`;
    const existing = this.entries.get(id);
    if (existing !== undefined) {
      this.assertSameDeclaration(existing, state);
      return existing;
    }
    // 刚用到这一份：先给缓存里留着的那台 host 的值（跟着的那台，或者上次跟着的那台），没有就给默认值
    const shownHostId = this.followedHostId ?? this.cache.lastHostId();
    const cached =
      shownHostId === undefined
        ? undefined
        : this.cache.read({ hostId: shownHostId, pluginId, name: state.name });
    const entry: Entry = {
      id,
      pluginId,
      definition: state,
      held: this.heldFromCache(state, cached),
      listeners: new Set(),
      subscription: undefined,
    };
    this.entries.set(id, entry);
    this.ensureSubscribed(entry);
    return entry;
  }

  // 一个状态名在一个插件里只能有一份声明：另拿来一份版本或规则不一样的，读出来、写进去的对不上
  private assertSameDeclaration(entry: Entry, state: StateDefinition): void {
    if (isSameState(entry.definition, state)) {
      return;
    }
    throw new RemoteError({
      code: ERROR_CODE_NOT_FOUND,
      message: `插件 ${entry.pluginId} 的状态 ${state.name} 已经按另一份声明在用，不能又拿来一份版本或规则不一样的`,
    });
  }

  // 手里还没有这次连接里 host 给的 revision（话题没开场，或者断线重连以后开场还没到）：先问一次，再跑 updater
  private async latestOf(entry: Entry, ref: StateRef): Promise<StateSnapshot> {
    if (entry.held.revision === undefined) {
      await this.refresh(entry, ref);
    }
    return this.currentOf(entry);
  }

  /** 向 host 要现在的样子，换到手里的。 */
  private async refresh(entry: Entry, ref: StateRef): Promise<void> {
    this.accept(entry, await this.remote.call('get', ref));
  }

  private currentOf(entry: Entry): StateSnapshot {
    const { value, revision } = entry.held;
    if (revision === undefined) {
      throw new Error(`状态 ${entry.id} 手里还没有 host 给的 revision`);
    }
    return { value, revision };
  }

  private followLocalHost(): void {
    const local = this.hosts.local();
    const hostId = local?.hostId ?? null;
    if (local === undefined || hostId === null) {
      this.followedHostId = null;
      this.entries.forEach((entry) => {
        this.forgetRevision(entry);
        this.closeSubscription(entry);
      });
      return;
    }
    if (local.state !== ONLINE) {
      // 断了（等着重连、正在连）：手里的 revision 是上一条连接给的，不能拿到下一条连接去比。值留着给 get 用，
      // 重连以后开场和新快照会重新给
      this.entries.forEach((entry) => this.forgetRevision(entry));
      return;
    }
    if (hostId === this.followedHostId) {
      return;
    }
    // 手上的值是哪台 host 留下的：跟着的那台，或者刚打开页面时按上次跟着的那台读的
    const shownHostId = this.followedHostId ?? this.cache.lastHostId();
    this.followedHostId = hostId;
    this.cache.setLastHostId(hostId);
    for (const entry of this.entries.values()) {
      // 换了一台：手上的值换成这台留下的（没有就是默认值），再重新订
      if (shownHostId !== hostId) {
        this.loadCached(entry);
      }
      this.closeSubscription(entry);
      this.ensureSubscribed(entry);
    }
  }

  private isLocalOnline(): boolean {
    return this.hosts.local()?.state === ONLINE;
  }

  // 关掉还要把句柄清掉：不然下一次以为什么都不用订
  private closeSubscription(entry: Entry): void {
    entry.subscription?.close();
    entry.subscription = undefined;
  }

  private ensureSubscribed(entry: Entry): void {
    const hostId = this.followedHostId;
    if (entry.subscription !== undefined || hostId === null) {
      return;
    }
    const args = { hostId, plugin: entry.pluginId, name: entry.definition.name };
    const handle = this.remote.watch('changes', args, {
      onOpening: ({ data }) => this.accept(entry, data),
      onEvent: (data) => this.accept(entry, data),
      // host 关了它（那边的插件停用了、没声明这份状态）：连接层留着的这条登记也要撤掉，不然重连的时候它会把
      // 被拒过的再订一遍，越攒越多。先放下，再 watch 或者 update 的时候重新订
      onClosed: () => {
        handle.close();
        if (entry.subscription === handle) {
          entry.subscription = undefined;
        }
      },
    });
    entry.subscription = handle;
  }

  // 收下 host 给的快照（开场、增量、get 的回答）：值变了才按声明查一遍、留一份在本地。
  // 不跟手里的比 revision，host 说的算：那边的文件被删过、重新从 0 数的时候，手里的 revision 反而更大。
  // 同一条连接上的帧是有序的，先收到的变化不会比后来的回答新。
  private accept(entry: Entry, snapshot: StateSnapshot): void {
    const isChanged = this.replace(entry, snapshot);
    if (!isChanged) {
      return;
    }
    // 值换了才查：读不懂的记一条日志，get 给默认值
    readStateValue(entry.definition, entry.held.value, this.warn);
    if (this.followedHostId !== null) {
      this.cache.write(this.cacheKeyOf(entry), {
        version: entry.definition.version,
        value: entry.held.value,
      });
    }
  }

  /** 换上手里的；值变了才通知监听的，回 `true`。 */
  private replace(entry: Entry, next: Held): boolean {
    const isChanged = JSON.stringify(entry.held.value) !== JSON.stringify(next.value);
    // 值没变就留着手里的那一份对象，只换 revision：get 靠「还是同一个对象」认出值没变，每次给同一个冻结的对象
    entry.held = isChanged ? next : { value: entry.held.value, revision: next.revision };
    if (isChanged) {
      this.notifyListeners(entry);
    }
    return isChanged;
  }

  // 一个监听抛错只影响它自己：写已经成了，结果不因为它变，别的监听照常收到
  private notifyListeners(entry: Entry): void {
    for (const listener of entry.listeners) {
      try {
        listener();
      } catch (error) {
        this.reportError(`状态 ${entry.id} 的监听出错了`, error);
      }
    }
  }

  // 断开的时候把 revision 丢掉、值留着：下一次 update 先向 host 要现在的样子
  private forgetRevision(entry: Entry): void {
    if (entry.held.revision !== undefined) {
      entry.held = { value: entry.held.value, revision: undefined };
    }
  }

  // 只在跟着一台 host 的时候调
  private loadCached(entry: Entry): void {
    const cached = this.cache.read(this.cacheKeyOf(entry));
    this.replace(entry, this.heldFromCache(entry.definition, cached));
  }

  // 缓存里留的要不要用：声明的版本一样才用，不一样（插件升级了）当没留过。按声明读一遍：读不懂的记一条日志
  private heldFromCache(definition: StateDefinition, cached: unknown): Held {
    const value =
      cachedValueOf(definition, cached) ??
      readStoredState(definition, undefined, ignoreWarning).json;
    readStateValue(definition, value, this.warn);
    return { value, revision: undefined };
  }

  private cacheKeyOf(entry: Entry): StateCacheKey {
    const hostId = this.followedHostId;
    if (hostId === null) {
      throw new Error('还没跟着本机 host，缓存里没有它的位置');
    }
    return { hostId, pluginId: entry.pluginId, name: entry.definition.name };
  }
}
