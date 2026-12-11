/**
 * 扩展点登记表（需求 0252，设计第 6.1、6.2 节）：壳子两侧各一份，口子和条目的静态部分在注册时登记，贡献方运行时只交条目的
 * 运行时部分；读的一方按条目叫醒贡献方。页面、host 共用这一份实现，只给壳子用（子路径 `@openatelier/sdk/extension-registry`，
 * 不进主入口）：插件经 ctx 上的 `extensions` 用它。
 */
import type { PluginId, Registrations } from '@openatelier/protocol';
import { Service, type Context } from 'cordis';
import type {
  EntryOf,
  ExtensionItem,
  ExtensionPointContract,
  ExtensionPointReader,
  RuntimeOf,
} from './extensions.ts';
import type { PluginContextBase } from './plugin-context.ts';
// 核对规则经主入口拿：页面上主入口是单独构建的共享模块，这个子路径打进页面时不能再带一份
import {
  checkExtensionEntry,
  isExtensionPointDeclared,
  occupantOf,
  type EntryRejection,
  type RulePlugin,
  type RulePoint,
} from '@openatelier/sdk';

/** 登记表认的插件：核对要的身份，加上它产物清单里的口子和条目。 */
export interface ExtensionPlugin extends RulePlugin {
  readonly registrations: Pick<Registrations, 'extensionPoints' | 'extensions'>;
}

/** 一条没登记上的条目：哪个插件、哪个口子的哪一条、为什么（`undeclared` 是运行时交了清单里没静态声明的）。 */
export interface ExtensionRejection {
  readonly plugin: PluginId;
  readonly point: string;
  readonly entry: string;
  readonly rejection: EntryRejection | { readonly reason: 'undeclared' };
}

/** 登记表靠这几样跟外面接上。 */
export interface ExtensionRegistryParts {
  /** 这一份管哪一侧的口子。 */
  readonly side: 'page' | 'host';
  /** 叫醒一个贡献方（这一侧的部分），等它有了结果。 */
  readonly activatePlugin: (id: PluginId) => Promise<void>;
  /** 叫醒往这个口子里插了条目的所有贡献方（`extension:<口子>` 条件），等它们有了结果。 */
  readonly activatePoint: (name: string) => Promise<void>;
  /** 一条条目没登记上（静态的那条重核时还拒着就不再报；交运行时部分交了清单里没有的那条每次都报）。 */
  readonly onRejected: (rejection: ExtensionRejection) => void;
}

type PluginExtensions = PluginContextBase['extensions'];

interface StaticEntry {
  readonly owner: ExtensionPlugin;
  readonly fields: Readonly<Record<string, unknown>> & { readonly id: string };
}

// 按种类排：系统 → 官方 → 个人，同一种按登记的先后。同一位置有几条时排在后面的是挑中的那条（设计第 6.2 节「非官方先于官方」；
// declared 的口子里能排进来的后来者都写了 takes）
const KIND_ORDER: Readonly<Record<RulePlugin['kind'], number>> = {
  system: 0,
  official: 1,
  personal: 2,
};

function runtimeKey(point: string, entryId: string, owner: PluginId): string {
  return `${point}\n${entryId}\n${owner}`;
}

/**
 * 一侧的扩展点登记表。口子的主人重载时表还在；贡献方停了它交的运行时部分自动撤（由调用方在它的 fiber 上撤），静态部分留着。
 * 每次登记、撤掉都把所有条目按 `plugin-rules` 重核一遍：种类按签名算，换了版本、导入以后会变。
 */
export class ExtensionRegistry {
  private readonly parts: ExtensionRegistryParts;
  private readonly plugins = new Map<PluginId, ExtensionPlugin>();
  private readonly runtimes = new Map<string, Readonly<Record<string, unknown>>>();
  private readonly listeners = new Set<() => void>();
  private accepted = new Map<string, StaticEntry[]>();
  private reported = new Set<string>();
  private rejected: readonly ExtensionRejection[] = [];
  private batchDepth = 0;
  private isDirty = false;

  constructor(parts: ExtensionRegistryParts) {
    this.parts = parts;
  }

  /** 登记一个插件的口子和条目（同一个 id 换掉旧的）。 */
  register(plugin: ExtensionPlugin): void {
    this.plugins.set(plugin.id, plugin);
    this.recheckUnlessBatching();
  }

  /**
   * 一批登记、撤掉做完再核一次、再报：一个个登记时中间那半截（顶替方登记了、被顶替的还没登记）会核出假的拒法。
   * `work` 返回 Promise 时等它完了再核；批没完时读的一方看到的是批开始前的登记，所以调用方要保证同一时间只有一批在改
   * （host 经 `PluginService` 的队列，页面在同步的一次 `syncExtensions` 里）。
   */
  batch(work: () => void): void;
  batch(work: () => Promise<void>): Promise<void>;
  batch(work: () => void | Promise<void>): void | Promise<void> {
    this.batchDepth += 1;
    let result: void | Promise<void>;
    try {
      result = work();
    } catch (error) {
      this.endBatch();
      throw error;
    }
    if (result instanceof Promise) {
      return result.finally(() => this.endBatch());
    }
    this.endBatch();
    return undefined;
  }

  /** 现在还拒着的静态条目（「界面插件」页签按它列诊断）：重核以后不再拒的不在里面。 */
  rejections(): readonly ExtensionRejection[] {
    return this.rejected;
  }

  /** 撤掉一个插件的口子和条目；没登记过的不算错。 */
  unregister(id: PluginId): void {
    if (!this.plugins.delete(id)) {
      return;
    }
    for (const key of this.runtimes.keys()) {
      if (key.endsWith(`\n${id}`)) {
        this.runtimes.delete(key);
      }
    }
    this.recheckUnlessBatching();
  }

  /**
   * 这个插件读这个口子。
   * @throws 名字不在它的 `requires.extensionPoints` 里、也不是它开的口子时
   */
  reader(plugin: RulePlugin, name: string): ExtensionPointReader<unknown, unknown> {
    if (!isExtensionPointDeclared(plugin, name)) {
      throw new Error(
        `插件 ${plugin.id} 没有声明要用口子 ${name}：写进清单的 requires.extensionPoints`,
      );
    }
    return {
      items: () => this.itemsOf(name),
      load: (entryId) => this.load(name, entryId),
      activate: () => this.parts.activatePoint(name),
      subscribe: (listener) => {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
      },
    };
  }

  /**
   * 贡献方交一条的运行时部分；回撤掉它的函数（贡献方停了时调）。
   * @throws 这一条不在它清单里静态声明了、登记上的条目里时
   */
  contribute(plugin: RulePlugin, name: string, entry: { readonly id: string }): () => void {
    const isDeclared = (this.accepted.get(name) ?? []).some(
      (accepted) => accepted.owner.id === plugin.id && accepted.fields.id === entry.id,
    );
    if (!isDeclared) {
      this.parts.onRejected({
        plugin: plugin.id,
        point: name,
        entry: entry.id,
        rejection: { reason: 'undeclared' },
      });
      throw new Error(
        `插件 ${plugin.id} 往口子 ${name} 里交的 ${entry.id} 不在它清单的 contributes.extensions 里，或者没登记上`,
      );
    }
    const key = runtimeKey(name, entry.id, plugin.id);
    this.runtimes.set(key, entry);
    this.notify();
    return () => {
      if (this.runtimes.get(key) === entry) {
        this.runtimes.delete(key);
        this.notify();
      }
    };
  }

  // 每个位置挑中的那一条（排在后面的），按登记的先后
  private chosenOf(name: string): StaticEntry[] {
    const chosen = new Map<string, StaticEntry>();
    for (const entry of this.accepted.get(name) ?? []) {
      chosen.set(entry.fields.id, entry);
    }
    return [...chosen.values()];
  }

  private itemsOf(name: string): ExtensionItem<unknown>[] {
    return this.chosenOf(name).map(({ owner, fields }) => ({
      entry: fields,
      owner: owner.id,
      isLoaded: this.runtimes.has(runtimeKey(name, fields.id, owner.id)),
    }));
  }

  // 只叫醒这一条的贡献方，等它登记完；起好了却没交运行时部分的，回 undefined
  private async load(name: string, entryId: string): Promise<unknown> {
    const chosen = this.chosenOf(name).find(({ fields }) => fields.id === entryId);
    if (chosen === undefined) {
      return undefined;
    }
    const key = runtimeKey(name, entryId, chosen.owner.id);
    if (!this.runtimes.has(key)) {
      await this.parts.activatePlugin(chosen.owner.id);
    }
    const runtime = this.runtimes.get(key);
    return runtime === undefined ? undefined : { ...chosen.fields, ...runtime };
  }

  private pointsOfSide(): Map<string, RulePoint> {
    const points = new Map<string, RulePoint>();
    for (const owner of this.plugins.values()) {
      for (const spec of owner.registrations.extensionPoints) {
        if (spec.side === this.parts.side) {
          points.set(spec.name, { spec, owner });
        }
      }
    }
    return points;
  }

  private orderedPlugins(): ExtensionPlugin[] {
    const order = [...this.plugins.keys()];
    return [...this.plugins.values()].toSorted(
      (left, right) =>
        KIND_ORDER[left.kind] - KIND_ORDER[right.kind] ||
        order.indexOf(left.id) - order.indexOf(right.id),
    );
  }

  private recheckUnlessBatching(): void {
    if (this.batchDepth > 0) {
      this.isDirty = true;
      return;
    }
    this.recheck();
  }

  private endBatch(): void {
    this.batchDepth -= 1;
    if (this.batchDepth > 0 || !this.isDirty) {
      return;
    }
    this.isDirty = false;
    this.recheck();
  }

  private recheck(): void {
    const seen = new Map<string, ExtensionRejection>();
    this.accepted = this.acceptedEntries(seen);
    this.reported = new Set(seen.keys());
    this.rejected = [...seen.values()];
    // 不再登记得上的条目，交过的运行时部分也撤掉
    for (const key of this.runtimes.keys()) {
      const [name, entryId, owner] = key.split('\n');
      const isStillAccepted = (this.accepted.get(name ?? '') ?? []).some(
        (entry) => entry.fields.id === entryId && entry.owner.id === owner,
      );
      if (!isStillAccepted) {
        this.runtimes.delete(key);
      }
    }
    this.notify();
  }

  // 按种类的先后把每一条过一遍规则：同一位置上已经有别人的，由规则看能不能顶替；拒的记进 seen
  private acceptedEntries(seen: Map<string, ExtensionRejection>): Map<string, StaticEntry[]> {
    const points = this.pointsOfSide();
    const candidates = this.orderedPlugins().flatMap((plugin) =>
      Object.entries(plugin.registrations.extensions).flatMap(([name, entries]) => {
        const point = points.get(name);
        return point === undefined
          ? []
          : entries.map((fields) => ({ plugin, name, point, fields }));
      }),
    );
    const accepted = new Map<string, StaticEntry[]>();
    for (const { plugin, name, point, fields } of candidates) {
      const list = accepted.get(name) ?? [];
      accepted.set(name, list);
      const occupant = occupantOf(
        list.filter((other) => other.fields.id === fields.id && other.owner.id !== plugin.id),
      );
      const rejection = checkExtensionEntry({
        point,
        contributor: plugin,
        entry: fields,
        occupant,
        strictness: 'register',
      });
      if (rejection === undefined) {
        list.push({ owner: plugin, fields });
      } else {
        this.reportOnce(seen, { plugin: plugin.id, point: name, entry: fields.id, rejection });
      }
    }
    return accepted;
  }

  // 同一条拒法只报一次：重核时还拒着的不再报
  private reportOnce(seen: Map<string, ExtensionRejection>, rejection: ExtensionRejection): void {
    const key = JSON.stringify(rejection);
    seen.set(key, rejection);
    if (!this.reported.has(key)) {
      this.parts.onRejected(rejection);
    }
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }
}

/**
 * 一个插件的 `ctx.extensions`（cordis 服务）：方法里的 `this.ctx` 是调用方的上下文，交的运行时部分记在调用方的 fiber 上，
 * 插件停了自动撤。每次都按这一代的插件核（`pluginOf`）。
 */
class PluginExtensionsService extends Service implements PluginExtensions {
  private readonly registry: ExtensionRegistry;
  private readonly pluginOf: () => RulePlugin | undefined;

  constructor(ctx: Context, registry: ExtensionRegistry, pluginOf: () => RulePlugin | undefined) {
    super(ctx, 'extensions');
    this.registry = registry;
    this.pluginOf = pluginOf;
  }

  // 口子按名字在运行时找，条目的类型只有调用方知道：签名照 0238 冻结的 `read<Point>(name)`，实现回通用的读法
  read<Point extends ExtensionPointContract>(
    name: string,
  ): ExtensionPointReader<EntryOf<Point>, RuntimeOf<Point>>;
  read(name: string): ExtensionPointReader<unknown, unknown> {
    return this.registry.reader(this.pluginNow(), name);
  }

  contribute<Point extends ExtensionPointContract>(
    name: string,
    entry: EntryOf<Point> & RuntimeOf<Point>,
  ): void {
    const plugin = this.pluginNow();
    // 条目的形状由口子的契约定，登记表只认 id：没有字符串 id 的交不进来
    const id: unknown = Reflect.get(Object(entry), 'id');
    if (typeof id !== 'string') {
      throw new TypeError(`往口子 ${name} 里交的条目要有字符串 id`);
    }
    const contributed = { ...Object(entry), id };
    this.ctx.effect(
      () => this.registry.contribute(plugin, name, contributed),
      `ctx.extensions.contribute(${name})`,
    );
  }

  private pluginNow(): RulePlugin {
    const plugin = this.pluginOf();
    if (plugin === undefined) {
      throw new Error('这个插件已经不在了');
    }
    return plugin;
  }
}

/** 给一个插件的隔离上下文挂上 `ctx.extensions`，回挂上的那一个（cordis 的服务在建的时候就挂到传进来的上下文上）。 */
export function mountExtensions(
  scope: Context,
  registry: ExtensionRegistry,
  pluginOf: () => RulePlugin | undefined,
): PluginExtensions {
  return new PluginExtensionsService(scope, registry, pluginOf);
}
