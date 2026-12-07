import {
  RemoteError,
  stateContract,
  type HostId,
  type JsonValue,
  type StateSnapshot,
} from '@openatelier/protocol';
import {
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
import { createChangeNotifier, type ChangeNotifier } from '../notifier.ts';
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
  /** 这一份按哪份声明读，按插件 id 和名字只认第一份。 */
  readonly definition: StateDefinition;
  held: Held;
  readonly changes: ChangeNotifier;
  subscription: TopicHandle | undefined;
}

// 冲突之后重跑 updater 的次数：第一次发出不算
const MAX_UPDATER_RERUNS = 3;
const ID_SEPARATOR = '/';
const ERROR_CODE_CONFLICT = 'CONFLICT';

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
 * 连上以后以 host 的为准、留一份在本地；断开的期间 `get` 还是上次的值。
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

  constructor(ctx: Context, options: StateServiceOptions) {
    super(ctx, 'state');
    this.hosts = options.hosts;
    this.roster = options.roster;
    this.cache = options.cache;
    this.remote = options.hosts.proxy(stateContract);
    // 日志记在建这个服务的上下文上：调用方的插件可能已经卸掉了
    const logger = ctx.logger('state');
    this.warn = (message: string) => logger.warn('%s', message);
    ctx.effect(() => {
      const stopFollowing = this.hosts.subscribe(() => this.followLocalHost());
      return () => {
        stopFollowing();
        this.entries.forEach((entry) => entry.subscription?.close());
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
      () => entry.changes.subscribe(listener),
      `ctx.state.watch(${entry.id})`,
    );
    return () => {
      void cancel();
    };
  }

  async update<Schema extends z.ZodType>(
    state: StateDefinition<Schema>,
    updater: (current: z.output<Schema>) => StateUpdate<Schema>,
  ): Promise<void> {
    const entry = this.entryFor(state);
    const hostId = this.followedHostId;
    if (hostId === null) {
      throw new RemoteError({ code: 'UNAVAILABLE', message: '还没连上本机的后台，状态改不了' });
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
      return existing;
    }
    // 刚用到这一份：先给缓存里留着的那台 host 的值（跟着的那台，或者上次跟着的那台），没有就给默认值
    const shownHostId = this.followedHostId ?? this.cache.lastHostId();
    const cached =
      shownHostId === undefined
        ? undefined
        : this.cache.read({ hostId: shownHostId, pluginId, name: state.name });
    const value =
      cachedValueOf(state, cached) ?? readStoredState(state, undefined, ignoreWarning).json;
    const entry: Entry = {
      id,
      pluginId,
      definition: state,
      held: { value, revision: undefined },
      changes: createChangeNotifier(),
      subscription: undefined,
    };
    this.entries.set(id, entry);
    this.ensureSubscribed(entry);
    return entry;
  }

  // 手里还没有这次连接里 host 给的 revision（话题还没开场）：先问一次，再跑 updater
  private async latestOf(entry: Entry, ref: StateRef): Promise<StateSnapshot> {
    if (entry.held.revision === undefined) {
      await this.refresh(entry, ref);
    }
    return this.currentOf(entry);
  }

  /** 向 host 要现在的样子，换到手里的。取回来的比刚收到的变化还旧（回答慢了一步）就不往回退。 */
  private async refresh(entry: Entry, ref: StateRef): Promise<void> {
    this.accept(entry, await this.remote.call('get', ref));
  }

  // 重跑一律以手里的为准：它一定不比 host 给过的任何快照旧
  private currentOf(entry: Entry): StateSnapshot {
    const { value, revision } = entry.held;
    if (revision === undefined) {
      throw new Error(`状态 ${entry.id} 手里还没有 host 给的 revision`);
    }
    return { value, revision };
  }

  private followLocalHost(): void {
    const hostId = this.hosts.local()?.hostId ?? null;
    if (hostId === null) {
      this.followedHostId = null;
      this.entries.forEach((entry) => {
        entry.subscription?.close();
        entry.subscription = undefined;
      });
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
      entry.subscription?.close();
      this.ensureSubscribed(entry);
    }
  }

  private ensureSubscribed(entry: Entry): void {
    const hostId = this.followedHostId;
    if (entry.subscription !== undefined || hostId === null) {
      return;
    }
    const args = { hostId, plugin: entry.pluginId, name: entry.definition.name };
    entry.subscription = this.remote.watch('changes', args, {
      onOpening: ({ data }) => this.accept(entry, data),
      onEvent: (data) => this.accept(entry, data),
      // host 关了它（那边的插件停用了、没声明这份状态）：先放下，再 watch 或者 update 成功的时候重新订
      onClosed: () => {
        entry.subscription = undefined;
      },
    });
  }

  // 收下 host 给的快照：留一份在本地，值变了才通知
  private accept(entry: Entry, snapshot: StateSnapshot): void {
    const currentRevision = entry.held.revision;
    const isStale = currentRevision !== undefined && snapshot.revision < currentRevision;
    if (isStale) {
      return;
    }
    readStateValue(entry.definition, snapshot.value, this.warn);
    const isChanged = this.replace(entry, snapshot);
    // 跟留着的一样就不用再写一遍
    if (isChanged && this.followedHostId !== null) {
      this.cache.write(this.cacheKeyOf(entry), {
        version: entry.definition.version,
        value: snapshot.value,
      });
    }
  }

  private loadCached(entry: Entry): void {
    const cached =
      this.followedHostId === null ? undefined : this.cache.read(this.cacheKeyOf(entry));
    const value =
      cachedValueOf(entry.definition, cached) ??
      readStoredState(entry.definition, undefined, ignoreWarning).json;
    this.replace(entry, { value, revision: undefined });
  }

  private cacheKeyOf(entry: Entry): StateCacheKey {
    const hostId = this.followedHostId;
    if (hostId === null) {
      throw new Error('还没跟着本机 host，缓存里没有它的位置');
    }
    return { hostId, pluginId: entry.pluginId, name: entry.definition.name };
  }

  /** 换上手里的；值变了才通知监听的，回 `true`。 */
  private replace(entry: Entry, held: Held): boolean {
    const isChanged = JSON.stringify(entry.held.value) !== JSON.stringify(held.value);
    entry.held = held;
    if (isChanged) {
      entry.changes.notify();
    }
    return isChanged;
  }
}
