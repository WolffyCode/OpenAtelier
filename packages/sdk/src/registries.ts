import type { Clipboard } from './clipboard.ts';
import type { AppearanceService } from './appearance.ts';
import type { CardTypeDefinition } from './card-type.ts';
import type { ChatRendererRegistry } from './chat-renderers.ts';
import type { ComponentDefinition } from './component.ts';
import type { AppInfo, HostPaths, PluginSelf } from './plugin-api.ts';
import type { SecretsApi } from './secrets.ts';
import type { StateStore } from './state.ts';
import type { ThemeRegistry } from './theme.ts';

/** 组件登记表 `ctx.components`。登记是插件的副作用：插件卸掉时自动撤掉。 */
export interface ComponentRegistry {
  /**
   * 登记一个组件；返回撤掉登记的函数。
   * @throws 同一个组件 id 已经登记过时
   */
  register(component: ComponentDefinition): () => Promise<void>;
}

/** 卡片类型登记表 `ctx.cardTypes`。登记了的卡片类型都会出现在右键「新建卡片」里。 */
export interface CardTypeRegistry {
  /**
   * 登记一种卡片类型；返回撤掉登记的函数。
   * @throws 同一个卡片类型 id 已经登记过时
   */
  register(cardType: CardTypeDefinition): () => Promise<void>;
}

declare module 'cordis' {
  interface Context {
    components: ComponentRegistry;
    cardTypes: CardTypeRegistry;
    chatRenderers: ChatRendererRegistry;
    themes: ThemeRegistry;
    appearance: AppearanceService;
    app: AppInfo;
    paths: HostPaths;
    self: PluginSelf;
    secrets: SecretsApi;
    state: StateStore;
    clipboard: Clipboard;
  }
}
