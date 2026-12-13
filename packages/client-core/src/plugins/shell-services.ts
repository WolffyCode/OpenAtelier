import {
  KERNEL_CONTRACTS,
  RemoteError,
  type PluginKind,
  type ServiceStatus,
} from '@openatelier/protocol';
import {
  isCallerAllowed,
  type PageContract,
  type PageFacade,
  type PluginCaller,
  createChangeNotifier,
} from '@openatelier/sdk';
import { Service, type Context } from 'cordis';
import { requireGestureIfAsked } from './gesture-rule.ts';
import { NO_UI_ROLES_STARTING, type UiRoleStates } from './ui-group.ts';

const ONLINE: ServiceStatus = { state: 'online' };
const STARTING: ServiceStatus = { state: 'starting' };
const NOBODY: ServiceStatus = {
  state: 'missing',
  reason: { 'zh-CN': '现在没有谁提供这项服务', en: 'Nothing provides this service right now' },
};

// 内核把自己当系统插件那一种来核：内核的页面侧服务都只给系统插件
const KERNEL_KIND: PluginKind = 'system';

/** 调门面的插件（需求 0284）：身份加上这一代的版本和代数，按调用方建的实现换了一代就重建。 */
interface PageCaller extends PluginCaller {
  readonly version: string;
  readonly generation: number;
}

/** 门面的调用方（需求 0284）：插件调时是它这一代；内核自己调时是 `undefined`，按系统插件那一种核 `allow`。 */
export type ShellCaller = PageCaller | undefined;

const SCOPED = Symbol('callerScoped');

/** 按调用方建的实现（需求 0284）：门面每次调用时把调用方交给它，同一代调用方只建一次。用 {@link callerScoped} 造。 */
export interface CallerScoped<Api extends object> {
  readonly [SCOPED]: (caller: ShellCaller) => Api;
}

/**
 * 包一个按调用方建实现的函数（需求 0284）：实现要知道是谁在调（按调用方核权限、按调用方的角色给数据）时，挂它而不是挂对象。
 */
export function callerScoped<Api extends object>(
  build: (caller: ShellCaller) => Api,
): CallerScoped<Api> {
  return { [SCOPED]: build };
}

function isCallerScoped(provider: object): provider is CallerScoped<object> {
  return Object.hasOwn(provider, SCOPED);
}

// 同一个插件的同一代：种类没变、换了一代（停了再起、升了一版）也算不同，实现可能按这一代的东西建（比如它担的角色）
function isSameCaller(first: ShellCaller, second: ShellCaller): boolean {
  if (first === undefined || second === undefined) {
    return first === second;
  }
  return (
    first.id === second.id &&
    first.kind === second.kind &&
    first.version === second.version &&
    first.generation === second.generation
  );
}

/** {@link ShellServices} 建的时候要的；不给的照默认。 */
export interface ShellServicesParts {
  /**
   * 版本组里各角色还在不在起（需求 0269）：担角色的契约没有提供方、那个角色还在起时，门面的状态是 `starting`，不是 `missing`。
   * 不给就当哪个角色都不在起。
   */
  readonly roles?: UiRoleStates;
  /** 此刻是不是在你亲手的一次点击、按键里（入口给的，需求 0291）；不给（无头客户端）就一律当不是。 */
  readonly isUserGesture?: () => boolean;
}

const NEVER_BY_HAND = (): boolean => false;

/**
 * 页面侧服务的提供方表和门面（需求 0264、0265）：内核（这一段还有替设置登记的设置入口）和界面系统插件把实现挂上来，壳子和插件
 * 按契约拿门面。
 * 门面就是契约的接口：每次调用先核调用方的种类在不在 `allow` 里、方法要亲手点时是不是在亲手点的那一下里（需求 0291）、提供方在
 * 不在，再转给此刻的实现；提供方换了门面不变。内核自己经门面调也一样核。
 */
export class ShellServices extends Service {
  private readonly providers = new Map<string, object>();
  private readonly changes = createChangeNotifier();
  private readonly kernelFacades = new Map<string, PageFacade<object>>();
  private readonly roles: UiRoleStates;
  private readonly isUserGesture: () => boolean;

  /** 建的时候就挂到 `ctx` 上（`ctx.shellServices`）：插件的服务中介按名字从这里找页面侧的服务。 */
  constructor(ctx: Context, parts: ShellServicesParts = {}) {
    super(ctx, 'shellServices');
    this.roles = parts.roles ?? NO_UI_ROLES_STARTING;
    this.isUserGesture = parts.isUserGesture ?? NEVER_BY_HAND;
  }

  /**
   * 给一个页面侧的内核契约挂上实现：一个对象，或者按调用方建实现的 {@link callerScoped}；回撤掉的函数。
   * @throws 不是登记在 `KERNEL_CONTRACTS` 里的页面侧契约、已经挂着实现时
   */
  provide<Api extends object>(
    contract: PageContract<Api>,
    implementation: Api | CallerScoped<Api>,
  ): () => void {
    const { name } = contract;
    if (KERNEL_CONTRACTS.get(name)?.side !== 'page') {
      throw new Error(
        `${name} 不是内核页面侧的服务：内核只提供 KERNEL_CONTRACTS 里 side 为 page 的`,
      );
    }
    return this.attach(name, implementation);
  }

  private attach(name: string, implementation: object): () => void {
    if (this.providers.has(name)) {
      throw new Error(`页面侧服务 ${name} 已经有实现了`);
    }
    this.providers.set(name, implementation);
    this.changes.notify();
    return () => {
      if (this.providers.get(name) !== implementation) {
        return;
      }
      this.providers.delete(name);
      this.changes.notify();
    };
  }

  /**
   * 给界面系统插件提供的页面侧服务挂上实现（需求 0265）：谁能提供、名字归不归它由服务中介核过，这里只管同名。回撤掉的函数。
   * @throws 已经有实现了（两个插件给同一个角色契约、页面侧同名）
   */
  providePlugin<Api extends object>(contract: PageContract<Api>, implementation: Api): () => void {
    return this.attach(contract.name, implementation);
  }

  /** 壳子自己用的门面：按系统插件那一种核；同一个契约拿到的永远是同一个对象。 */
  kernelFacade<Api extends object>(contract: PageContract<Api>): PageFacade<Api>;
  // 同名就是同一份契约（KERNEL_CONTRACTS 按名字唯一），接口类型跟着契约走：缓存里按名字取
  kernelFacade(contract: PageContract<object>): PageFacade<object> {
    const cached = this.kernelFacades.get(contract.name);
    if (cached !== undefined) {
      return cached;
    }
    const facade = this.facade(contract, () => undefined);
    this.kernelFacades.set(contract.name, facade);
    return facade;
  }

  /**
   * 一个调用方用这个契约的门面：`caller` 每次调用时取，插件换代后种类可能变；内核自己用时回 `undefined`。
   * @throws 每次调用时：种类不在 `allow` 里、要亲手点却不在点击按键里（`PERMISSION_DENIED`）；没有提供方（`UNAVAILABLE`）
   */
  facade<Api extends object>(
    contract: PageContract<Api>,
    caller: () => ShellCaller,
  ): PageFacade<Api>;
  // 方法从规则里一个个建出来，接口类型只有契约知道：规则保证了接口的每个方法都在
  facade(contract: PageContract<object>, caller: () => ShellCaller): PageFacade<object> {
    const { name } = contract;
    const implementationFor = this.implementationsFor(name);
    const methods = Object.fromEntries(
      Object.keys(contract.methods).map((method) => [
        method,
        (...args: unknown[]): unknown => {
          const now = caller();
          const kind = now?.kind ?? KERNEL_KIND;
          if (!isCallerAllowed(contract, { kind: 'method', name: method }, kind)) {
            throw new RemoteError({
              code: 'PERMISSION_DENIED',
              message: `${name}.${method} 不给 ${kind} 插件用`,
            });
          }
          requireGestureIfAsked(`${name}.${method}`, contract.methods[method], this.isUserGesture);
          const implementation = implementationFor(now);
          return Reflect.apply(Reflect.get(implementation, method), implementation, args);
        },
      ]),
    );
    const role = KERNEL_CONTRACTS.get(name)?.role;
    const status = (): ServiceStatus => {
      if (this.providers.has(name)) {
        return ONLINE;
      }
      const isRoleStarting = role !== undefined && this.roles.isStarting(role);
      return isRoleStarting ? STARTING : NOBODY;
    };
    const onStatus = (listener: (status: ServiceStatus) => void): (() => void) => {
      let last = status().state;
      const check = (): void => {
        const now = status();
        if (now.state !== last) {
          last = now.state;
          listener(now);
        }
      };
      const stopProviders = this.changes.subscribe(check);
      const stopRoles = this.roles.subscribe(check);
      return () => {
        stopProviders();
        stopRoles();
      };
    };
    return { ...methods, status, onStatus };
  }

  // 一个门面此刻该调的实现：挂的是对象就是它；按调用方建的，同一个提供方、同一代调用方只建一次
  private implementationsFor(name: string): (caller: ShellCaller) => object {
    let built: { provider: object; caller: ShellCaller; implementation: object } | undefined;
    return (caller) => {
      const provider = this.providers.get(name);
      if (provider === undefined) {
        throw new RemoteError({ code: 'UNAVAILABLE', message: `现在没有谁提供 ${name}` });
      }
      if (!isCallerScoped(provider)) {
        return provider;
      }
      if (built?.provider === provider && isSameCaller(built.caller, caller)) {
        return built.implementation;
      }
      const implementation = provider[SCOPED](caller);
      built = { provider, caller, implementation };
      return implementation;
    };
  }
}

declare module 'cordis' {
  interface Context {
    shellServices: ShellServices;
  }
}
