import type { CardTypeDefinition, CardTypeRegistry } from '@openatelier/sdk';
import { Service, type Context } from 'cordis';
import { createChangeNotifier } from '../notifier.ts';
import type { PluginRoster } from '../plugins/plugin-roster.ts';

/** 卡片类型登记表 `ctx.cardTypes` 的实现：登记是登记方 fiber 上的副作用，插件卸掉时自动撤掉。 */
export class CardTypeRegistryService extends Service implements CardTypeRegistry {
  private readonly byId = new Map<string, CardTypeDefinition>();
  private readonly changes = createChangeNotifier();
  private sortedCache: readonly CardTypeDefinition[] | undefined;
  private readonly roster: PluginRoster;

  constructor(ctx: Context, roster: PluginRoster) {
    super(ctx, 'cardTypes');
    this.roster = roster;
  }

  register(cardType: CardTypeDefinition): () => Promise<void> {
    return this.ctx.effect(() => {
      if (this.byId.has(cardType.id)) {
        throw new Error(`卡片类型 ${cardType.id} 已经登记过了`);
      }
      const forget = this.roster.note(this.ctx.fiber, 'cardTypes', cardType.id);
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
    return this.byId.get(cardTypeId);
  }

  /**
   * 所有卡片类型，按 id 排序：插件是异步装上的，按登记顺序排每次会不一样。
   * 登记表没变时返回同一个数组，界面可以直接拿它当外部状态订阅。
   */
  list(): readonly CardTypeDefinition[] {
    this.sortedCache ??= [...this.byId.values()].toSorted((first, second) =>
      first.id.localeCompare(second.id),
    );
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

  private handleChange(): void {
    this.sortedCache = undefined;
    this.changes.notify();
  }
}
