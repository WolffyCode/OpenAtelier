import { createChangeNotifier } from '@openatelier/sdk';
import type { ComponentDefinition, ComponentRegistry } from '@openatelier/sdk';
import { Service, type Context } from 'cordis';
import type { PluginTable } from '../plugins/plugin-table.ts';

/**
 * 组件登记表 `ctx.components` 的实现：登记是登记方 fiber 上的副作用，插件卸掉时自动撤掉。插件只能登记它清单里声明了的
 * 组件（需求 0106）。
 */
export class ComponentRegistryService extends Service implements ComponentRegistry {
  private readonly byId = new Map<string, ComponentDefinition>();
  private readonly changes = createChangeNotifier();
  private readonly pluginTable: PluginTable;

  constructor(ctx: Context, pluginTable: PluginTable) {
    super(ctx, 'components');
    this.pluginTable = pluginTable;
  }

  register(component: ComponentDefinition): () => Promise<void> {
    return this.ctx.effect(() => {
      if (this.byId.has(component.id)) {
        throw new Error(`组件 ${component.id} 已经登记过了`);
      }
      const forget = this.pluginTable.note(this.ctx.fiber, 'components', component.id);
      this.byId.set(component.id, component);
      this.changes.notify();
      return () => {
        this.byId.delete(component.id);
        forget();
        this.changes.notify();
      };
    }, `ctx.components.register(${component.id})`);
  }

  /** 按 id 找组件；没登记时返回 `undefined`。 */
  get(componentId: string): ComponentDefinition | undefined {
    return this.byId.get(componentId);
  }

  /** 所有登记了的组件。 */
  list(): ComponentDefinition[] {
    return [...this.byId.values()];
  }

  /**
   * 能接这种场景的组件，按 id 排序：几个都能接时取第一个，每次结果一样（需求 0003）。
   * 以后交给配置里的打开规则定。
   */
  acceptorsOf(kind: string): ComponentDefinition[] {
    return [...this.byId.values()]
      .filter((component) => component.accepts.includes(kind))
      .toSorted((first, second) => first.id.localeCompare(second.id));
  }

  /** 登记表变了（登记、撤掉）就调 `listener`；返回取消订阅的函数。 */
  subscribe(listener: () => void): () => void {
    return this.changes.subscribe(listener);
  }
}
