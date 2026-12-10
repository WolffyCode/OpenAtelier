// 构建时由 vite.config.ts 现生成的模块（需求 0106），源码在 boot/plugin-tables.ts

declare module 'virtual:openatelier/bundled-plugins' {
  import type { PluginSource } from '@openatelier/client-core';
  /** 出厂清单里有前端半的插件，按出厂清单的顺序。 */
  export const bundledPlugins: readonly PluginSource[];
}

declare module 'virtual:openatelier/test-plugins' {
  import type { PluginSource } from '@openatelier/client-core';
  /** 仅测试构建当第三方装的夹具插件；别的构建是空表。 */
  export const testPlugins: readonly PluginSource[];
}

declare module 'virtual:openatelier/app-version' {
  /** 软件的完整版本号：按 Git 历史算的三段 + 通道（alpha 带提交号），跟 app.json 里的一样。 */
  export const appVersion: string;
}
