import { activationOf, sourceManifestSchema, type RegistryEntry } from '@openatelier/sdk';

// 构建时生成的几个模块（需求 0106、0242）：Vite 插件按测试构建的夹具插件表、这次构建的版本号现生成，仓库里没有这些文件，
// 入口的源码里也就没有任何插件 id、不 import 插件包。插件本身不编进页面（按本机 host 的注册表取），只有测试构建编进夹具

/** 夹具插件表：`testPlugins`，仅测试构建有内容；别的构建是空表。 */
export const TEST_PLUGINS_MODULE = 'virtual:openatelier/test-plugins';
/** 软件的完整版本号：`appVersion`。 */
export const APP_VERSION_MODULE = 'virtual:openatelier/app-version';

/** 编进测试构建的夹具在注册表里的版本号和代数：不发布、只有这一份。 */
const FIXTURE_VERSION = '0.0.0-alpha';
const FIXTURE_GENERATION = 1;

/** 表里的一项：注册表的一条，和前端部分的包名（生成的代码按它 import）。 */
export interface PluginTableEntry {
  readonly entry: RegistryEntry;
  readonly packageName: string;
}

/**
 * 夹具在注册表里的那一条，照它的第 2 版源清单拼（不经打包，没有记录登记）：组件、卡片种类、命令、主题、口子里的条目
 * 取源清单里静态写的，触发条件跟打包同一条规则算，当个人插件、本地来源。
 * @throws 源清单不合第 2 版时
 */
export function fixtureRegistryEntryOf(rawManifest: unknown): RegistryEntry {
  const manifest = sourceManifestSchema.parse(rawManifest);
  const contributes = manifest.contributes ?? {};
  const components = contributes.components ?? [];
  const extensions = contributes.extensions ?? {};
  return {
    id: manifest.id,
    version: FIXTURE_VERSION,
    generation: FIXTURE_GENERATION,
    kind: 'personal',
    origin: 'local',
    page: {
      parts: ['page'],
      registrations: {
        components,
        cardTypes: contributes.cardTypes ?? [],
        services: [],
        extensionPoints: [],
        extensions,
        commands: contributes.commands ?? [],
        themes: contributes.themes ?? [],
        settingsTabs: contributes.settingsTabs ?? [],
      },
      activation: activationOf(manifest, { components, extensions }),
      inject: [],
      imports: {},
    },
  };
}

/**
 * 生成夹具插件表（{@link TEST_PLUGINS_MODULE}）的模块源码：`export const testPlugins = [ { entry, load }, … ];`，按插件分开
 * import，一个出错只坏它自己。
 */
export function testPluginTableSource(entries: readonly PluginTableEntry[]): string {
  const items = entries.map(
    ({ entry, packageName }) =>
      `  { entry: ${JSON.stringify(entry)}, load: () => import(${JSON.stringify(packageName)}) },`,
  );
  return ['export const testPlugins = [', ...items, '];', ''].join('\n');
}

/** 生成软件版本号的模块源码。 */
export function appVersionSource(version: string): string {
  return `export const appVersion = ${JSON.stringify(version)};\n`;
}
