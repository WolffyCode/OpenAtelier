import { createChangeNotifier } from '@openatelier/sdk';
import type { CardTypeDefinition, CardTypeRegistry } from '@openatelier/sdk';
import { Service, type Context } from 'cordis';
import type { PluginTable } from '../plugins/plugin-table.ts';

/**
 * 卡片类型登记表 `ctx.cardTypes` 的实现：登记是登记方 fiber 上的副作用，插件卸掉时自动撤掉。插件的卡片种类不等它的代码跑
 * 就在（插件表里的声明，需求 0250）；插件运行时登记的必须在声明里。
 */
export class CardTypeRegistryService extends Service implements CardTypeRegistry {
  private readonly byId = new Map<string, CardTypeDefinition>();
  private readonly changes = createChangeNotifier();
  private sortedCache: readonly CardTypeDefinition[] | undefined;
  private readonly pluginTable: PluginTable;

  constructor(ctx: Context, pluginTable: PluginTable) {
    super(ctx, 'cardTypes');
    this.pluginTable = pluginTable;
    // 注册表换了，声明的卡片种类跟着变
    ctx.effect(() => pluginTable.subscribe(() => this.handleChange()), 'cardTypes.declared');
  }

  register(cardType: CardTypeDefinition): () => Promise<void> {
    return this.ctx.effect(() => {
      if (this.byId.has(cardType.id)) {
        throw new Error(`卡片类型 ${cardType.id} 已经登记过了`);
      }
      const forget = this.pluginTable.note(this.ctx.fiber, 'cardTypes', cardType.id);
      this.byId.set(cardType.id, cardType);
      this.handleChange();
      return () => {
        this.byId.delete(cardType.id);
        forget();
        this.handleChange();
      };
    }, `ctx.cardTypes.register(${cardType.id})`);
  }

  /** 按 id 找卡片类型；没登记时返回 `undefined`。 */
  get(cardTypeId: string): CardTypeDefinition | undefined {
    return this.list().find((cardType) => cardType.id === cardTypeId);
  }

  /**
   * 所有卡片类型，按 id 排序：插件是异步装上的，按登记顺序排每次会不一样。
   * 登记表没变时返回同一个数组，界面可以直接拿它当外部状态订阅。
   */
  list(): readonly CardTypeDefinition[] {
    this.sortedCache ??= this.mergedCardTypes();
    return this.sortedCache;
  }

  /** 指向某个组件的第一种卡片类型（按 id 排序），页签的标题、图标算不出来时用它的顶上。 */
  findByComponent(componentId: string): CardTypeDefinition | undefined {
    return this.list().find((cardType) => cardType.component === componentId);
  }

  /** 登记表变了（登记、撤掉）就调 `listener`；返回取消订阅的函数。 */
  subscribe(listener: () => void): () => void {
    return this.changes.subscribe(listener);
  }

  // 插件声明的和运行时登记的按 id 合成一份；同一种以声明为准：宫格在插件跑前跑后一样，插件运行时改不了标题、颜色、指向的组件
  private mergedCardTypes(): readonly CardTypeDefinition[] {
    const declared = this.pluginTable.declaredCardTypes();
    const byId = new Map([...this.byId.values(), ...declared].map((each) => [each.id, each]));
    return [...byId.values()].toSorted((first, second) => first.id.localeCompare(second.id));
  }

  private handleChange(): void {
    this.sortedCache = undefined;
    this.changes.notify();
  }
}
