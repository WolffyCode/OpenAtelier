import type { PluginRole } from '@openatelier/sdk';

// 构建时生成的几个模块（需求 0106）：Vite 插件按出厂清单、测试构建的夹具插件表、根 package.json 现生成，仓库里没有这些文件，
// 入口的源码里也就没有任何插件 id、不 import 插件包

/** 出厂插件表：`bundledPlugins`，每个有前端半的出厂插件一项。 */
export const BUNDLED_PLUGINS_MODULE = 'virtual:openatelier/bundled-plugins';
/** 夹具插件表：`demoPlugins`，仅测试构建有内容、当第三方装；开发模式是空表，正式构建不引用它。 */
export const DEMO_PLUGINS_MODULE = 'virtual:openatelier/demo-plugins';
/** 软件的完整版本号：`appVersion`。 */
export const APP_VERSION_MODULE = 'virtual:openatelier/app-version';

/** 表里的一项：交给加载器的插件来源，`load` 由生成的代码按包名 import。 */
export interface PluginTableEntry {
  readonly id: string;
  readonly role: PluginRole;
  /** `plugin.json` 的内容，原样内联。 */
  readonly manifest: unknown;
  /** 前端半的包名；import 它得到入口模块。 */
  readonly packageName: string;
  /** 一开始就停用。 */
  readonly isDisabled: boolean;
}

function entrySource(entry: PluginTableEntry): string {
  const fields = [
    `id: ${JSON.stringify(entry.id)}`,
    `role: ${JSON.stringify(entry.role)}`,
    `manifest: ${JSON.stringify(entry.manifest)}`,
    `isDisabled: ${String(entry.isDisabled)}`,
    // 按插件分开 import：一个插件的代码加载出错只坏它自己
    `load: () => import(${JSON.stringify(entry.packageName)})`,
  ];
  return `  { ${fields.join(', ')} },`;
}

/** 生成一张插件表的模块源码：`export const <名字> = [ … ];`。 */
export function pluginTableSource(
  exportName: string,
  entries: readonly PluginTableEntry[],
): string {
  return [`export const ${exportName} = [`, ...entries.map(entrySource), '];', ''].join('\n');
}

/** 生成软件版本号的模块源码。 */
export function appVersionSource(version: string): string {
  return `export const appVersion = ${JSON.stringify(version)};\n`;
}
