import type { PluginId, PluginKind } from '@openatelier/protocol';
import type { ContributionKindName, PluginDiagnostic } from '@openatelier/sdk';
import type { Context, Fiber } from 'cordis';
import { fiberChain } from '../fiber-chain.ts';
import { createChangeNotifier } from '../notifier.ts';

/** 加载器装上的一个插件是谁：id、种类、版本，和产物清单里静态登记的组件（只有这些能登记）。 */
export interface PluginIdentity {
  readonly id: PluginId;
  readonly kind: PluginKind;
  readonly version: string;
  readonly components: readonly string[];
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
 * 插件身份表（需求 0106）：哪个 fiber 是哪个插件，它登记了什么。身份只由加载器记，插件改不了，所以登记表能放心按它分
 * 种类（系统、官方、个人）；登记表从调用方的 fiber 往上找，不是任何插件登记的（外壳自己、测试直接装的）就没有身份。
 */
export class PluginRoster {
  private readonly byFiber = new WeakMap<Fiber, MutableActivity>();
  private readonly byComponent = new Map<string, MutableActivity>();
  private readonly changes = createChangeNotifier();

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
   * @throws 登记的是组件、产物清单的静态登记里却没有这一项时：这次登记被拒，诊断记在这个插件上
   */
  note(fiber: Fiber, kindName: ContributionKindName, id: string): () => void {
    const activity = this.activityOf(fiber);
    if (activity === undefined) {
      return () => undefined;
    }
    this.assertDeclared(activity, kindName, id);
    if (kindName === 'components') {
      if (this.byComponent.has(id)) {
        throw new Error(`组件 ${id} 已经有插件归属，不能重复登记`);
      }
      this.byComponent.set(id, activity);
    }
    const ids = activity.registered.get(kindName) ?? [];
    activity.registered.set(kindName, [...ids, id]);
    this.changes.notify();
    return () => {
      if (kindName === 'components') {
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

  /** 有插件登记或撤掉了什么、记了诊断就调 `listener`；返回取消订阅的函数。 */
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

  // 组件按产物清单的静态登记核对（设计第 3.2 节）；别的种类运行时才记，不查
  private assertDeclared(activity: MutableActivity, kindName: ContributionKindName, id: string) {
    const { identity } = activity;
    if (kindName !== 'components' || identity.components.includes(id)) {
      return;
    }
    activity.diagnostics.push({
      code: 'undeclared-component',
      params: { kind: kindName, type: id },
    });
    this.changes.notify();
    throw new Error(
      `插件 ${identity.id} 的产物清单 registrations.components 里没有 ${id}，不能登记：先在源清单里声明`,
    );
  }
}
