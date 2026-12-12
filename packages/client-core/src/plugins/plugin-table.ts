import {
  componentCondition,
  isPageCondition,
  type CommandEntry,
  type DisplayText,
  type HostId,
  type PluginDiagnosticInfo,
  type PluginId,
  type PluginKind,
  type RegistryEntry,
} from '@openatelier/protocol';
import {
  CARD_COLORS,
  type CardTypeDefinition,
  type PluginDiagnostic,
  type RulePlugin,
  createChangeNotifier,
  type PluginSettingsTabs,
} from '@openatelier/sdk';
import type { Context, Fiber } from 'cordis';
import { fiberChain } from '../fiber-chain.ts';

/** 加载器装上的一个插件是谁：id、种类、版本，和产物清单里静态登记的组件、卡片种类（只有这些能登记）。 */
export interface PluginIdentity {
  readonly id: PluginId;
  readonly kind: PluginKind;
  readonly version: string;
  readonly components: readonly string[];
  readonly cardTypes: readonly string[];
}

/** 一个插件这一次起来以后攒下的：登记了什么（贡献种类 → id）、核对登记时记的诊断。 */
export interface PluginActivity {
  readonly identity: PluginIdentity;
  readonly registered: ReadonlyMap<string, readonly string[]>;
  readonly diagnostics: readonly PluginDiagnostic[];
}

interface MutableActivity extends PluginActivity {
  readonly registered: Map<string, string[]>;
  readonly diagnostics: PluginDiagnostic[];
}

/**
 * 页面上登记着的一个插件：注册表里的那一条，结果报给哪台 host（测试构建编进页面的夹具没连上本机 host 时是 null）。
 */
export interface TableEntry {
  readonly entry: RegistryEntry;
  readonly hostId: HostId | null;
}

/**
 * 一个插件的前端部分在这个窗口里到了哪一步（需求 0255，页签占位按它画）：正在起（含等主机带起后台部分）、起好了、起不来
 * （带诊断，已报给 host）、这会儿取不到（只在这个窗口算，重连后再取）。还没触发过的没有这一项。
 */
export type PageStartStatus =
  | { readonly phase: 'starting' }
  | { readonly phase: 'started' }
  | { readonly phase: 'failed'; readonly diagnostic: PluginDiagnosticInfo }
  | { readonly phase: 'unreachable' };

/**
 * 外壳要一个组件时，请哪几台主机带起它的后台部分（需求 0255）：页签对着的那台；页签没有主机（旧画布）时一台都不请，只起
 * 前端部分。
 */
export type ComponentRequestListener = (condition: string, hostIds: readonly HostId[]) => void;

/**
 * 本机 host 插件列表（`openatelier.shell/plugins` 的 `list` 话题）里的一个插件，页签占位要的那几样（需求 0255、0260）：名字、
 * 状态（见 protocol 的 `PLUGIN_LIST_STATES`，线上收字符串）、装没装、卸载过没有、总清单里能不能装。停用、文件被改过、卸载了的
 * 插件不在注册表里，只有列表里有它。
 */
export interface ListedPlugin {
  readonly id: PluginId;
  /** 系统插件不算「装了插件」（需求 0269：设置自己就是系统插件）。 */
  readonly kind: PluginKind;
  readonly name: DisplayText;
  readonly state: string;
  readonly isInstalled: boolean;
  /** 起不来被自动停用的（`disabledReason: problem`）：占位写「有问题，已停用」，不是你停的那种。 */
  readonly isStoppedByProblem: boolean;
  /** 卸载过、现在没装。 */
  readonly isUninstalled: boolean;
  /** 总清单里有它、这台主机能装（没装的「安装」按它给）。 */
  readonly canInstall: boolean;
}

// 组件 id 写成「<插件 id>/<名字>」（设计第 7.2 节）：注册表里没有的插件（停用了）按它认组件归谁
const COMPONENT_ID_SEPARATOR = '/';

const COMPONENT_KIND = 'components';
const CARD_TYPE_KIND = 'cardTypes';

/** 注册表的一条在页面上的身份：静态登记了哪些组件、卡片种类。 */
export function pluginIdentityOf(entry: RegistryEntry): PluginIdentity {
  const { registrations } = entry.page;
  return {
    id: entry.id,
    kind: entry.kind,
    version: entry.version,
    components: registrations.components.map(({ type }) => type),
    cardTypes: registrations.cardTypes.map(({ id }) => id),
  };
}

/** 两条注册表是不是同一个版本的同一代。 */
export function isSameGeneration(first: RegistryEntry, second: RegistryEntry): boolean {
  return first.version === second.version && first.generation === second.generation;
}

// 页面这一侧认的条件（设计第 4.2 节）：组件的页签要画了、页面侧的口子被查
function pageConditionsOf(entry: RegistryEntry): string[] {
  return entry.page.activation.filter((condition) => isPageCondition(condition));
}

// 产物清单里的卡片种类跟 sdk 的定义同样的字段；颜色是线上的字符串，不认识的那一种不进宫格
function declaredCardTypesOf(entry: RegistryEntry): CardTypeDefinition[] {
  return entry.page.registrations.cardTypes.flatMap((cardType) => {
    const color = CARD_COLORS.find((each) => each === cardType.color);
    return color === undefined ? [] : [{ ...cardType, color }];
  });
}

/** 核对规则认的插件：是谁、哪一种、清单里要什么（需求 0252：门面、扩展点按它核）。 */
export function rulePluginOf(entry: RegistryEntry): RulePlugin {
  return { id: entry.id, kind: entry.kind, requires: entry.page.requires };
}

/**
 * 页面上的插件表（需求 0106、0250，方案第 1.1 节的 `PluginTable`，原来的插件身份表并进来）：
 * - 注册：提供页面的本机 host 推来的注册表里每个有前端部分的插件，产物清单里的组件、卡片种类登记成「已声明」，代码不跑
 *   （宫格看得到、页签知道组件归谁、该触发谁）；页面这一侧的触发条件也记在这里（设计第 3.2、3.5 节）。
 * - 身份：哪个 fiber 是哪个插件，它登记了什么。身份只由加载器记，插件改不了，所以登记表能放心按它分种类（系统、官方、
 *   个人）；登记表从调用方的 fiber 往上找，不是任何插件登记的（外壳自己、测试直接装的）就没有身份。
 */

export class PluginTable {
  private readonly entries = new Map<PluginId, TableEntry>();
  private readonly byFiber = new WeakMap<Fiber, MutableActivity>();
  private readonly byComponent = new Map<string, MutableActivity>();
  private readonly changes = createChangeNotifier();
  private readonly requestListeners = new Set<ComponentRequestListener>();
  private readonly pageStatuses = new Map<PluginId, PageStartStatus>();
  private listed: ReadonlyMap<PluginId, ListedPlugin> = new Map();

  /**
   * 换成这一份注册表（只放有前端部分的）：新加的登记上，没了的撤掉。回撤掉的、换了版本或代数的插件，调用方停掉它们在跑的
   * 那一代。
   */
  apply(entries: readonly TableEntry[]): PluginId[] {
    const next = new Map(entries.map((each) => [each.entry.id, each]));
    const stale = [...this.entries].filter(([id, { entry }]) => {
      const replacement = next.get(id)?.entry;
      return replacement === undefined || !isSameGeneration(entry, replacement);
    });
    const isUnchanged = stale.length === 0 && [...next.keys()].every((id) => this.entries.has(id));
    this.entries.clear();
    for (const [id, each] of next) {
      this.entries.set(id, each);
    }
    // 撤掉、换了代的那一代在这个窗口里到哪一步了作废：新一代要再触发才起
    for (const [id] of stale) {
      this.pageStatuses.delete(id);
    }
    if (!isUnchanged) {
      this.changes.notify();
    }
    return stale.map(([id]) => id);
  }

  /** 登记着的这个插件；没登记是 undefined。 */
  entryOf(id: PluginId): TableEntry | undefined {
    return this.entries.get(id);
  }

  /** 页面这一侧认这个条件（`component:<组件 id>`、`extension:<口子>`）的插件。 */
  idsFor(condition: string): PluginId[] {
    return [...this.entries.values()]
      .filter(({ entry }) => pageConditionsOf(entry).includes(condition))
      .map(({ entry }) => entry.id);
  }

  /** 声明了这个组件的插件（代码跑没跑都算）；没有插件声明它是 undefined。 */
  declaredOwnerOf(componentId: string): PluginId | undefined {
    const found = [...this.entries.values()].find(({ entry }) =>
      entry.page.registrations.components.some(({ type }) => type === componentId),
    );
    return found?.entry.id;
  }

  /** 声明了这个组件的插件登记在哪台主机（从宫格建页签时记进页签，需求 0255）；没有插件声明、或测试构建的夹具没连上 host 时是 undefined。 */
  declaredHostOf(componentId: string): HostId | undefined {
    const owner = this.declaredOwnerOf(componentId);
    return owner === undefined ? undefined : (this.entries.get(owner)?.hostId ?? undefined);
  }

  /**
   * 声明了这个组件的插件这一代还没触发过（需求 0255）：注册表后到、换了代以后组件没挂上的页签要再请一次。没有插件声明它、
   * 或已经触发过（正在起、起好了、起不来、取不到）都不算。
   */
  isAwaitingTrigger(componentId: string): boolean {
    const owner = this.declaredOwnerOf(componentId);
    return owner !== undefined && !this.pageStatuses.has(owner);
  }

  /** 换成本机 host 插件列表里的这一份（需求 0255）；跟上一份一样就不通知。 */
  applyList(plugins: readonly ListedPlugin[]): void {
    const next = new Map(plugins.map((plugin) => [plugin.id, plugin]));
    const isUnchanged = JSON.stringify([...next]) === JSON.stringify([...this.listed]);
    this.listed = next;
    if (!isUnchanged) {
      this.changes.notify();
    }
  }

  /**
   * 插件列表里提供这个组件的插件：注册表里声明了它的那一个；注册表里没有（停用了）就按组件 id 前面的插件 id 找。列表里没有
   * 是 undefined。
   */
  listedOwnerOf(componentId: string): ListedPlugin | undefined {
    const [prefix = ''] = componentId.split(COMPONENT_ID_SEPARATOR);
    return this.listed.get(this.declaredOwnerOf(componentId) ?? prefix);
  }

  /**
   * 这台主机上有没有用户装的插件（设计第 7.4 节「一个插件都没有」，需求 0260）：注册表里登记着的（含开发版的仓库插件），或插件列表
   * 里装着的（停用了的也算装着）。系统插件不算（需求 0269）：设置、画布这些一直在，算上就再也不会「一个插件都没有」。都没有时
   * 空画布正中写「还没有装插件」。
   */
  hasAnyPlugin(): boolean {
    const isRegistered = [...this.entries.values()].some(({ entry }) => entry.kind !== 'system');
    const isListed = [...this.listed.values()].some(
      ({ isInstalled, kind }) => isInstalled && kind !== 'system',
    );
    return isRegistered || isListed;
  }

  /** 插件列表里这个插件的名字；列表里没有它（还没收到列表、测试构建的夹具）就用它的 id。 */
  nameOf(id: PluginId): DisplayText {
    return this.listed.get(id)?.name ?? id;
  }

  /** 这个插件的前端部分在这个窗口里到了哪一步；还没触发过、或注册表撤掉、换了代以后是 undefined。 */
  pageStatusOf(id: PluginId): PageStartStatus | undefined {
    return this.pageStatuses.get(id);
  }

  /** 触发器记下一个插件的前端部分到了哪一步（需求 0255）；没登记的不记。 */
  setPageStatus(id: PluginId, status: PageStartStatus): void {
    if (!this.entries.has(id)) {
      return;
    }
    this.pageStatuses.set(id, status);
    this.changes.notify();
  }

  /** 登记着的插件清单里写的命令（需求 0264）：快捷键页不等代码跑就列出来，按登记先后。 */
  declaredCommands(): {
    readonly pluginId: PluginId;
    readonly commands: readonly CommandEntry[];
  }[] {
    return [...this.entries.values()]
      .map(({ entry }) => ({ pluginId: entry.id, commands: entry.page.registrations.commands }))
      .filter(({ commands }) => commands.length > 0);
  }

  /** 登记着的插件在清单里往设置挂的页、子页、节（需求 0270），按登记先后；没写的不列。 */
  declaredSettingsTabs(): PluginSettingsTabs[] {
    return [...this.entries.values()]
      .map(({ entry }) => ({
        pluginId: entry.id,
        kind: entry.kind,
        name: this.nameOf(entry.id),
        tabs: entry.page.registrations.settingsTabs,
      }))
      .filter(({ tabs }) => tabs.length > 0);
  }

  /** 登记着的插件声明的卡片种类（宫格里这些格子不等代码跑就在，设计第 3.2 节）。 */
  declaredCardTypes(): CardTypeDefinition[] {
    return [...this.entries.values()].flatMap(({ entry }) => declaredCardTypesOf(entry));
  }

  /**
   * 外壳要画一个组件、它没挂上：声明了它的插件就触发（交给 {@link PluginTable.onRequest} 的触发器），后台部分只请 `hostId`
   * 这台主机带起来，`null`（页签没记主机）就一台都不请（需求 0255）。返回有没有插件声明它；没有就是真的「没这个组件」。
   */
  requestComponent(componentId: string, hostId: HostId | null): boolean {
    if (this.declaredOwnerOf(componentId) === undefined) {
      return false;
    }
    const condition = componentCondition(componentId);
    const hostIds = hostId === null ? [] : [hostId];
    for (const listener of this.requestListeners) {
      listener(condition, hostIds);
    }
    return true;
  }

  /** 触发器订外壳发来的条件；返回取消的函数。 */
  onRequest(listener: ComponentRequestListener): () => void {
    this.requestListeners.add(listener);
    return () => this.requestListeners.delete(listener);
  }

  /** 加载器起插件时调：这个 fiber 和它下面的都算这个插件。返回这一次攒下的东西，插件重起时换一份新的。 */
  attach(fiber: Fiber, identity: PluginIdentity): PluginActivity {
    const activity: MutableActivity = { identity, registered: new Map(), diagnostics: [] };
    this.byFiber.set(fiber, activity);
    return activity;
  }

  /** 调用方是哪个插件；不是加载器装的插件时是 `undefined`。 */
  identityOf(fiber: Fiber): PluginIdentity | undefined {
    return this.activityOf(fiber)?.identity;
  }

  /**
   * 记下调用方登记了一项，登记撤掉时调返回的函数忘掉它。不是插件登记的不记。
   * @throws 登记的是组件或卡片种类、产物清单的静态登记里却没有这一项时：这次登记被拒，诊断记在这个插件上
   */
  note(fiber: Fiber, kindName: string, id: string): () => void {
    const activity = this.activityOf(fiber);
    if (activity === undefined) {
      return () => undefined;
    }
    this.assertDeclared(activity, kindName, id);
    if (kindName === COMPONENT_KIND) {
      if (this.byComponent.has(id)) {
        throw new Error(`组件 ${id} 已经有插件归属，不能重复登记`);
      }
      this.byComponent.set(id, activity);
    }
    const ids = activity.registered.get(kindName) ?? [];
    activity.registered.set(kindName, [...ids, id]);
    this.changes.notify();
    return () => {
      if (kindName === COMPONENT_KIND) {
        this.byComponent.delete(id);
      }
      const remaining = (activity.registered.get(kindName) ?? []).filter((each) => each !== id);
      activity.registered.set(kindName, remaining);
      this.changes.notify();
    };
  }

  /**
   * 外壳在模型 create 之前调用：按实际组件登记认领模型及其子 fiber，不按类型名前缀猜身份。
   * 不是插件登记的组件不认领；归属随模型上下文销毁而撤销，已有直接归属时拒绝覆盖。
   */
  adopt(context: Context, componentId: string): void {
    const activity = this.byComponent.get(componentId);
    if (activity === undefined) {
      return;
    }
    if (this.byFiber.has(context.fiber)) {
      throw new Error(`模型 ${context.fiber.name} 已经有插件归属，不能再次认领`);
    }
    context.effect(() => {
      this.byFiber.set(context.fiber, activity);
      return () => {
        this.byFiber.delete(context.fiber);
      };
    }, `plugin ownership: ${componentId}`);
  }

  /** 注册表换了、有插件登记或撤掉了什么、记了诊断就调 `listener`；返回取消订阅的函数。 */
  subscribe(listener: () => void): () => void {
    return this.changes.subscribe(listener);
  }

  private activityOf(fiber: Fiber): MutableActivity | undefined {
    for (const each of fiberChain(fiber)) {
      const activity = this.byFiber.get(each);
      if (activity !== undefined) {
        return activity;
      }
    }
    return undefined;
  }

  // 组件、卡片种类按产物清单的静态登记核对（设计第 3.2、3.3 节）；别的种类运行时才记，不查
  private assertDeclared(activity: MutableActivity, kindName: string, id: string) {
    const { identity } = activity;
    const declared = new Map<string, readonly string[]>([
      [COMPONENT_KIND, identity.components],
      [CARD_TYPE_KIND, identity.cardTypes],
    ]).get(kindName);
    if (declared === undefined || declared.includes(id)) {
      return;
    }
    activity.diagnostics.push({
      code: 'undeclared-component',
      params: { kind: kindName, type: id },
    });
    this.changes.notify();
    throw new Error(
      `插件 ${identity.id} 的产物清单 registrations.${kindName} 里没有 ${id}，不能登记：先在源清单里声明`,
    );
  }
}
