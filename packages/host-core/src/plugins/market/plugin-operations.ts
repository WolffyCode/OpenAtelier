import { RemoteError, type PluginId } from '@openatelier/protocol';
import type { PluginService, PluginServiceStore } from '../plugin-service.ts';
import type { InstalledState } from '../store/installed-record.ts';

/** 插件的操作要的东西。 */
export interface PluginOperationsParts {
  /** 插件仓（这次读得出时才有操作）。 */
  readonly store: PluginServiceStore;
  readonly plugins: PluginService;
}

type InstalledPlugin = InstalledState['plugins'][string];

/**
 * 内核服务 `openatelier.shell/plugins` 里会改东西的操作（需求 0254，设计第 10.6、14.3 节）：先按状态机改 `installed.json`，
 * 再让插件服务换上、撤掉。停用、启用只认 `installed.json` 的 `isEnabled`（出入第 6 条）。
 */
export class PluginOperations {
  private readonly parts: PluginOperationsParts;

  constructor(parts: PluginOperationsParts) {
    this.parts = parts;
  }

  /**
   * 停用、启用（P8，第 10.6 节第 9 条）：只给官方、个人插件。停用撤掉登记、停掉在跑的；启用重新登记、等触发。已经是这样的
   * 什么都不做。
   * @throws `NOT_FOUND` 没装这个插件；`PERMISSION_DENIED` 系统插件
   */
  async setEnabled(id: PluginId, isEnabled: boolean): Promise<void> {
    const plugin = await this.customPluginOf(id, '系统插件停不了');
    if (plugin.isEnabled === isEnabled) {
      return;
    }
    const change = await this.record({ type: isEnabled ? 'enabled' : 'disabled', id });
    if (!isEnabled) {
      await this.parts.plugins.remove(id);
      return;
    }
    await this.useCurrent(id, change.state);
  }

  /**
   * 重新加载（P9，第 10.6 节第 11 条）：起不来自动停用的，删掉问题、重新登记；在跑的，同一版换一代重起。
   * @throws `NOT_FOUND` 没装这个插件；`INVALID_INPUT` 是你停用的（要先启用）
   */
  async reload(id: PluginId): Promise<void> {
    const plugin = await this.installedPluginOf(id);
    if (plugin.disabledReason === 'you') {
      throw new RemoteError({ code: 'INVALID_INPUT', message: `插件 ${id} 是你停用的，先启用` });
    }
    const state =
      plugin.disabledReason === 'problem'
        ? (await this.record({ type: 'reloaded', id })).state
        : await this.readInstalled();
    await this.useCurrent(id, state);
  }

  private async useCurrent(id: PluginId, state: InstalledState): Promise<void> {
    const plugin = state.plugins[id];
    if (plugin === undefined) {
      return;
    }
    const { kind, origin } = plugin;
    await this.parts.plugins.useStoreVersion(id, { kind, origin, version: plugin.current.version });
  }

  private record(event: Parameters<PluginServiceStore['store']['apply']>[0][number]) {
    const { store, dataLocators } = this.parts.store;
    return store.apply([event], dataLocators);
  }

  private async readInstalled(): Promise<InstalledState> {
    return (await this.parts.store.store.read()).state;
  }

  private async installedPluginOf(id: PluginId): Promise<InstalledPlugin> {
    const plugin = (await this.readInstalled()).plugins[id];
    if (plugin === undefined) {
      throw new RemoteError({ code: 'NOT_FOUND', message: `没装插件 ${id}` });
    }
    return plugin;
  }

  // 停用、卸载只给自定义插件
  private async customPluginOf(id: PluginId, refusal: string): Promise<InstalledPlugin> {
    const plugin = await this.installedPluginOf(id);
    if (plugin.kind === 'system') {
      throw new RemoteError({ code: 'PERMISSION_DENIED', message: `${refusal}：${id}` });
    }
    return plugin;
  }
}
