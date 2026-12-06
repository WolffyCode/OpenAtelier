import type { SettingsTabDefinition, SettingsTabRegistry } from '@openatelier/sdk';
import { Service, type Context } from 'cordis';
import { fiberChain } from '../fiber-chain.ts';
import { createChangeNotifier } from '../notifier.ts';

/** 设置页签分两组：设置插件自己登记的是系统的，别的都是组件的。 */
export type SettingsTabGroup = 'system' | 'component';

// 归哪一组看是谁登记的，不看页签 id：id 是登记方自己写的
const SETTINGS_PLUGIN = 'openatelier.settings';

/** 设置页签登记表 `ctx.settingsTabs` 的实现（需求 0048）：登记是登记方 fiber 上的副作用，插件卸掉时自动撤掉。 */
export class SettingsTabRegistryService extends Service implements SettingsTabRegistry {
  private readonly groups: Readonly<Record<SettingsTabGroup, Map<string, SettingsTabDefinition>>> =
    { system: new Map(), component: new Map() };
  private readonly changes = createChangeNotifier();
  private listCache: Partial<Record<SettingsTabGroup, readonly SettingsTabDefinition[]>> = {};

  constructor(ctx: Context) {
    super(ctx, 'settingsTabs');
  }

  register(tab: SettingsTabDefinition): () => Promise<void> {
    const isSystem = fiberChain(this.ctx.fiber).some((fiber) => fiber.name === SETTINGS_PLUGIN);
    const group = this.groups[isSystem ? 'system' : 'component'];
    return this.ctx.effect(() => {
      if (this.get(tab.id) !== undefined) {
        throw new Error(`设置页签 ${tab.id} 已经登记过了`);
      }
      group.set(tab.id, tab);
      this.handleChange();
      return () => {
        group.delete(tab.id);
        this.handleChange();
      };
    }, `ctx.settingsTabs.register(${tab.id})`);
  }

  /** 按 id 找页签；没登记时返回 `undefined`。 */
  get(tabId: string): SettingsTabDefinition | undefined {
    return this.groups.system.get(tabId) ?? this.groups.component.get(tabId);
  }

  /**
   * 一组里的页签。系统的都由设置插件登记，按登记的先后；组件的按 id 排：插件是异步装上的，按登记先后排每次会不一样。
   * 登记表没变时返回同一个数组。
   */
  list(group: SettingsTabGroup): readonly SettingsTabDefinition[] {
    const cached = this.listCache[group];
    if (cached !== undefined) {
      return cached;
    }
    const tabs = [...this.groups[group].values()];
    const listed =
      group === 'system'
        ? tabs
        : tabs.toSorted((first, second) => first.id.localeCompare(second.id));
    this.listCache[group] = listed;
    return listed;
  }

  /** 打开设置默认停在哪个页签：第一个系统的，没有就是第一个组件的；一个都没登记时是 `undefined`。 */
  first(): SettingsTabDefinition | undefined {
    return this.list('system')[0] ?? this.list('component')[0];
  }

  /** 登记表变了（登记、撤掉）就调 `listener`；返回取消订阅的函数。 */
  subscribe(listener: () => void): () => void {
    return this.changes.subscribe(listener);
  }

  private handleChange(): void {
    this.listCache = {};
    this.changes.notify();
  }
}
