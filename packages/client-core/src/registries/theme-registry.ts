import { createChangeNotifier } from '@openatelier/sdk';
import type { ThemeDefinition, ThemeRegistry } from '@openatelier/sdk';
import { Service, type Context } from 'cordis';
import type { PluginTable } from '../plugins/plugin-table.ts';

/** 主题登记表 `ctx.themes` 的实现（需求 0103）：登记是登记方 fiber 上的副作用，插件卸掉时自动撤掉。 */
export class ThemeRegistryService extends Service implements ThemeRegistry {
  private readonly byId = new Map<string, ThemeDefinition>();
  private readonly changes = createChangeNotifier();
  private sortedCache: readonly ThemeDefinition[] | undefined;
  private readonly pluginTable: PluginTable;

  constructor(ctx: Context, pluginTable: PluginTable) {
    super(ctx, 'themes');
    this.pluginTable = pluginTable;
  }

  register(theme: ThemeDefinition): () => Promise<void> {
    return this.ctx.effect(() => {
      if (this.byId.has(theme.id)) {
        throw new Error(`主题 ${theme.id} 已经登记过了`);
      }
      const forget = this.pluginTable.note(this.ctx.fiber, 'themes', theme.id);
      this.byId.set(theme.id, theme);
      this.handleChange();
      return () => {
        this.byId.delete(theme.id);
        forget();
        this.handleChange();
      };
    }, `ctx.themes.register(${theme.id})`);
  }

  list(): readonly ThemeDefinition[] {
    // 插件是异步装上的，按登记顺序排每次会不一样
    this.sortedCache ??= [...this.byId.values()].toSorted((first, second) =>
      first.id.localeCompare(second.id),
    );
    return this.sortedCache;
  }

  get(id: string): ThemeDefinition | undefined {
    return this.byId.get(id);
  }

  subscribe(listener: () => void): () => void {
    return this.changes.subscribe(listener);
  }

  private handleChange(): void {
    this.sortedCache = undefined;
    this.changes.notify();
  }
}
