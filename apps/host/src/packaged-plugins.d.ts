// 打包时由 scripts/release/bundles.ts 现生成的模块（需求 0224）

declare module 'virtual:openatelier/packaged-plugins' {
  import type { PackagedPlugin } from '@openatelier/host-core';
  /** 出厂清单里的插件，按出厂清单的顺序；空壳版是空表。 */
  export const packagedPlugins: readonly PackagedPlugin[];
}
