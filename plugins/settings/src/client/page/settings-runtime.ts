import type {
  AvoidApi,
  NotificationsApi,
  PageFacade,
  PluginMarketApi,
  WindowApi,
} from '@openatelier/sdk';
import type { ComponentsApi, OverlaysApi, ShortcutsApi } from '@openatelier/ui';
import { createContext, useContext } from 'react';
import type { SettingsPage } from '../registry/settings-page.ts';
import type { SettingsRegistry } from '../registry/settings-registry.ts';
import type { SettingsHost } from '../registry/settings-page.ts';
import type { SettingsUi } from './settings-ui.ts';

/** 设置的界面用到的内核门面：插件 `apply` 里经 `ctx.services.use` 拿好交进来（需求 0269）。 */
export interface SettingsFacades {
  readonly components: PageFacade<ComponentsApi>;
  readonly notifications: PageFacade<NotificationsApi>;
  readonly overlays: PageFacade<OverlaysApi>;
  readonly avoid: PageFacade<AvoidApi>;
  readonly window: PageFacade<WindowApi>;
  readonly shortcuts: PageFacade<ShortcutsApi>;
  /** 插件表和市场：撤页时看那个插件是停用、卸载了，还是起不来被停了。 */
  readonly pluginMarket: PageFacade<PluginMarketApi>;
}

/** 设置插件的这一份：设置页、页签登记表、界面状态和要用的门面（需求 0269，插件自己建，不在内核运行时上）。 */
export interface SettingsRuntime {
  readonly page: SettingsPage;
  readonly registry: SettingsRegistry;
  /** 本机 host 是哪一台（主机组的页对着它）；还没连上是 `null`。 */
  readonly host: SettingsHost;
  readonly ui: SettingsUi;
  readonly facades: SettingsFacades;
}

/** 设置的界面拿这一份的上下文：面板挂进面板层时套上。 */
export const SettingsRuntimeContext = createContext<SettingsRuntime | null>(null);

/** 取设置这一份。 */
export function useSettingsRuntime(): SettingsRuntime {
  const runtime = useContext(SettingsRuntimeContext);
  if (runtime === null) {
    throw new Error('useSettingsRuntime 只能在设置面板里面用');
  }
  return runtime;
}
