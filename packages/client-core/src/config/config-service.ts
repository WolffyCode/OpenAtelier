import {
  assertConfigScope,
  resolveConfig,
  type ConfigDefinition,
  type ConfigItems,
  type ConfigScope,
} from '@openatelier/config';
import {
  configContract,
  configStateSchema,
  RemoteError,
  type ConfigChange,
  type ConfigProblem,
  type ConfigState,
  type HostId,
} from '@openatelier/protocol';
import {
  assertConfigAccess,
  type ConfigStore,
  type HostConnections,
  type ScopedConfigStore,
  type ServiceProxy,
  type TopicHandle,
} from '@openatelier/sdk';
import { Service, type Context } from 'cordis';
import type { z } from 'zod';
import type { PluginTable } from '../plugins/plugin-table.ts';
import { createChangeNotifier, type ChangeNotifier } from '../notifier.ts';

/**
 * 上次从 host 拿到的配置在本地留的一份：语言、快捷键、打开哪张画布在连上 host 之前就要用，所以要能同步读。
 * 存不了、读不到都不能抛错，当没留过。
 */
export interface ConfigCache {
  /** 读出留着的；没有时是 `undefined`。内容不用校验，由配置服务按声明查。 */
  read(category: string): unknown;
  write(category: string, values: ConfigItems): void;
}

/** {@link ConfigService} 要用的东西。 */
export interface ConfigServiceOptions {
  readonly pluginTable: PluginTable;
  readonly hosts: HostConnections;
  readonly cache: ConfigCache;
}

/** 用到了的一类配置。 */
interface Category {
  state: ConfigState;
  readonly changes: ChangeNotifier;
  subscription: TopicHandle | undefined;
}

const cachedValuesSchema = configStateSchema.shape.values;

function isSameState(first: ConfigState, second: ConfigState): boolean {
  return JSON.stringify(first) === JSON.stringify(second);
}

/**
 * 客户端的 `ctx.config`（需求 0050、0245）：跟着本机 host 的配置，用到哪一类订哪一类；连上之前是上次留在本地的值。
 * 设备范围的分类存在提供页面的那台主机上，主机范围的经 `forHost` 写明哪台；现在两种都在本机 host 上，
 * 别的主机等多主机那一版。
 */
export class ConfigService extends Service implements ConfigStore {
  private readonly pluginTable: PluginTable;
  private readonly hosts: HostConnections;
  private readonly cache: ConfigCache;
  private readonly remote: ServiceProxy<typeof configContract>;
  private readonly categories = new Map<string, Category>();
  /** 现在跟着的本机 host；还没连上过、撤掉了时是 `null`。 */
  private followedHostId: HostId | null = null;

  constructor(ctx: Context, options: ConfigServiceOptions) {
    super(ctx, 'config');
    this.pluginTable = options.pluginTable;
    this.hosts = options.hosts;
    this.cache = options.cache;
    this.remote = options.hosts.proxy(configContract);
    ctx.effect(() => {
      const stopFollowing = this.hosts.subscribe(() => this.followLocalHost());
      return () => {
        stopFollowing();
        this.categories.forEach((category) => category.subscription?.close());
      };
    }, 'ctx.config');
    this.followLocalHost();
  }

  get<Schema extends z.ZodObject>(config: ConfigDefinition<Schema, 'device'>): z.output<Schema> {
    return this.read(config, 'device');
  }

  problems(config: ConfigDefinition<z.ZodObject, 'device'>): readonly ConfigProblem[] {
    return this.problemsOf(config, 'device');
  }

  watch(config: ConfigDefinition<z.ZodObject, 'device'>, listener: () => void): () => void {
    return this.watchOf(config, 'device', listener);
  }

  update(
    config: ConfigDefinition<z.ZodObject, 'device'>,
    changes: readonly ConfigChange[],
  ): Promise<void> {
    return this.write(config, 'device', changes);
  }

  forHost(hostId: HostId): ScopedConfigStore<'host'> {
    this.assertFollowing(hostId);
    // 每次都再核一遍：结果被存下来以后本机 host 换了，不能悄悄落到另一台上
    return {
      get: (config) => {
        this.assertFollowing(hostId);
        return this.read(config, 'host');
      },
      problems: (config) => {
        this.assertFollowing(hostId);
        return this.problemsOf(config, 'host');
      },
      watch: (config, listener) => {
        this.assertFollowing(hostId);
        return this.watchOf(config, 'host', listener);
      },
      update: async (config, changes) => {
        this.assertFollowing(hostId);
        await this.write(config, 'host', changes);
      },
    };
  }

  private assertFollowing(hostId: HostId): void {
    if (hostId !== this.followedHostId) {
      throw new Error(`配置只跟着本机 host；${hostId} 要等多主机那一版`);
    }
  }

  private read<Schema extends z.ZodObject>(
    config: ConfigDefinition<Schema>,
    scope: ConfigScope,
  ): z.output<Schema> {
    this.assertAccess(config, scope, 'read');
    return resolveConfig(config, this.category(config).state.values);
  }

  private problemsOf(config: ConfigDefinition, scope: ConfigScope): readonly ConfigProblem[] {
    this.assertAccess(config, scope, 'read');
    return this.category(config).state.problems;
  }

  private watchOf(config: ConfigDefinition, scope: ConfigScope, listener: () => void): () => void {
    this.assertAccess(config, scope, 'read');
    return this.observe(config).changes.subscribe(listener);
  }

  private async write(
    config: ConfigDefinition,
    scope: ConfigScope,
    changes: readonly ConfigChange[],
  ): Promise<void> {
    this.assertAccess(config, scope, 'write');
    const hostId = this.followedHostId;
    if (hostId === null) {
      throw new RemoteError({ code: 'UNAVAILABLE', message: '还没连上本机的后台，配置改不了' });
    }
    // 先订上：返回时 get 要已经是新值
    this.observe(config);
    await this.remote.call('update', { hostId, category: config.category, changes: [...changes] });
  }

  private assertAccess(
    config: ConfigDefinition,
    scope: ConfigScope,
    operation: 'read' | 'write',
  ): void {
    assertConfigScope(config, scope);
    const identity = this.pluginTable.identityOf(this.ctx.fiber);
    const owner = identity === undefined ? undefined : { id: identity.id, kind: identity.kind };
    assertConfigAccess(config.category, operation, owner);
  }

  private observe(config: ConfigDefinition): Category {
    const category = this.category(config);
    if (category.subscription === undefined) {
      this.subscribe(config.category, category);
    }
    return category;
  }

  private category({ category: name }: ConfigDefinition): Category {
    const existing = this.categories.get(name);
    if (existing !== undefined) {
      return existing;
    }
    const cached = cachedValuesSchema.safeParse(this.cache.read(name));
    const category: Category = {
      state: { values: cached.data ?? {}, problems: [] },
      changes: createChangeNotifier(),
      subscription: undefined,
    };
    this.categories.set(name, category);
    this.subscribe(name, category);
    return category;
  }

  private followLocalHost(): void {
    const hostId = this.hosts.local()?.hostId ?? null;
    if (hostId === this.followedHostId) {
      return;
    }
    this.followedHostId = hostId;
    this.categories.forEach((category, name) => this.subscribe(name, category));
  }

  private subscribe(name: string, category: Category): void {
    category.subscription?.close();
    category.subscription = undefined;
    const hostId = this.followedHostId;
    if (hostId === null) {
      return;
    }
    const handleState = (state: ConfigState): void => this.replaceState(name, category, state);
    const handle = this.remote.watch(
      'values',
      { hostId, category: name },
      {
        onOpening: ({ data }) => handleState(data),
        onEvent: handleState,
        onClosed: () => {
          handle.close();
          if (category.subscription === handle) {
            category.subscription = undefined;
          }
        },
      },
    );
    category.subscription = handle;
  }

  private replaceState(name: string, category: Category, next: ConfigState): void {
    if (isSameState(category.state, next)) {
      return;
    }
    category.state = next;
    this.cache.write(name, next.values);
    category.changes.notify();
  }
}
