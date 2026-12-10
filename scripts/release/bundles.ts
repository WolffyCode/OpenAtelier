/**
 * 打包时把 host 和 Mac 客户端的主进程各打成 JS（需求 0224）：装好的应用里没有仓库、没有 TS 源码。
 * - host：入口 `apps/host/src/packaged-main.ts`，出厂插件的清单和两半由这里生成的表静态编进去；
 * - 主进程：入口 `apps/desktop/src/main.ts`，旁边带上 preload。
 * 内部引擎的包不编进 host：它要从磁盘上找自己的文件、用同一个程序起自己的进程，单独装进 node_modules（package-app.ts）。
 */
import { copyFileSync, existsSync, readFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { join } from 'node:path';
import { bundledPluginsSchema, type BundledPlugin } from '@openatelier/sdk';
import { build, type Plugin } from 'vite';
import { readEngineDeclaration } from '../lib/engine-declaration.ts';

const PACKAGED_PLUGINS_MODULE = 'virtual:openatelier/packaged-plugins';
// Rollup 的约定：虚拟模块解析出来的 id 前面加 \0，别的插件就不会去碰它
const VIRTUAL_PREFIX = '\0';
const HOST_ENTRY = 'apps/host/src/packaged-main.ts';
const MAIN_ENTRY = 'apps/desktop/src/main.ts';
const TEST_HOOKS_SOURCE = 'apps/desktop/src/test-hooks.ts';
// 正式包里换上的：没有任何测试开关，连变量名都不带（需求 0226）
const NO_TEST_HOOKS_SOURCE = 'export function readTestHooks() {\n  return undefined;\n}\n';
const PRELOAD = 'apps/desktop/src/preload.cjs';
const BUNDLED_PLUGINS_FILE = 'plugins/bundled.json';
const HALF_ENTRIES = {
  host: join('src', 'host', 'index.ts'),
  shared: join('src', 'shared', 'index.ts'),
  client: join('src', 'client', 'index.ts'),
} as const;
const ID_SEPARATOR = '.';
/** `@scope/name/子路径` 里包名占前两段。 */
const SCOPED_PACKAGE_PARTS = 2;
const NODE_TARGET = 'node24';
// ws 可选的原生加速包，没装就走纯 JS；不编进去、也不装
const OPTIONAL_NATIVE_PACKAGES: ReadonlySet<string> = new Set(['bufferutil', 'utf-8-validate']);
const BUILTIN_MODULES: ReadonlySet<string> = new Set(builtinModules);

/** 打好的 host 入口和主进程入口的文件名。 */
const HOST_BUNDLE_FILE = 'host.js';
export const MAIN_BUNDLE_FILE = 'main.js';
const PRELOAD_FILE = 'preload.cjs';

function isNodeBuiltin(id: string): boolean {
  return id.startsWith('node:') || BUILTIN_MODULES.has(id);
}

function packageNameOf(id: string): string {
  const parts = id.split('/');
  return id.startsWith('@') ? parts.slice(0, SCOPED_PACKAGE_PARTS).join('/') : (parts[0] ?? id);
}

function virtualModule(name: string, source: string): Plugin {
  return {
    name: 'openatelier-packaged-plugins',
    resolveId: (id) => (id === name ? VIRTUAL_PREFIX + id : undefined),
    load: (id) => (id === VIRTUAL_PREFIX + name ? source : undefined),
  };
}

function pluginEntrySource(repository: string, bundled: BundledPlugin): string {
  const directory = join(
    repository,
    'plugins',
    bundled.id.slice(bundled.id.indexOf(ID_SEPARATOR) + 1),
  );
  const manifest: unknown = JSON.parse(readFileSync(join(directory, 'plugin.json'), 'utf8'));
  const hostEntry = join(directory, HALF_ENTRIES.host);
  const sharedEntry = join(directory, HALF_ENTRIES.shared);
  const loadHost = existsSync(hostEntry)
    ? `() => import(${JSON.stringify(hostEntry)})`
    : 'undefined';
  const loadShared = existsSync(sharedEntry)
    ? `loadShared: () => import(${JSON.stringify(sharedEntry)}),`
    : '';
  return [
    '{',
    `  bundled: ${JSON.stringify(bundled)},`,
    `  manifest: ${JSON.stringify(manifest)},`,
    `  hasClient: ${String(existsSync(join(directory, HALF_ENTRIES.client)))},`,
    `  ${loadShared}`,
    `  loadHost: ${loadHost},`,
    '}',
  ].join('\n');
}

/**
 * 打进 host 的出厂插件表：按仓库的出厂清单，每个插件内联清单、静态 import 两半。空壳版是空表，用来验「0 个插件也能起来」。
 * @throws 出厂清单读不了或不合格式、插件目录里没有清单时（打包出了错，不该带着坏的表往下走）
 */
export function packagedPluginsSource(repository: string, isEmptyShell: boolean): string {
  const { plugins } = bundledPluginsSchema.parse(
    JSON.parse(readFileSync(join(repository, BUNDLED_PLUGINS_FILE), 'utf8')),
  );
  const entries = isEmptyShell
    ? []
    : plugins.map((bundled) => pluginEntrySource(repository, bundled));
  return `export const packagedPlugins = [${entries.join(',\n')}];\n`;
}

/** 把 host 打成 `<outDir>/host.js`（加上动态加载的分块）；内部引擎的包留给 node_modules。 */
export async function buildHostBundle(
  repository: string,
  outDir: string,
  isEmptyShell: boolean,
): Promise<void> {
  const engineScope = readEngineDeclaration().packageScope;
  const isExternal = (id: string): boolean =>
    isNodeBuiltin(id) ||
    id.startsWith(engineScope) ||
    OPTIONAL_NATIVE_PACKAGES.has(packageNameOf(id));
  await build({
    configFile: false,
    root: repository,
    logLevel: 'warn',
    plugins: [
      virtualModule(PACKAGED_PLUGINS_MODULE, packagedPluginsSource(repository, isEmptyShell)),
    ],
    ssr: { noExternal: true, target: 'node' },
    build: {
      ssr: join(repository, HOST_ENTRY),
      outDir,
      emptyOutDir: true,
      target: NODE_TARGET,
      minify: false,
      rolldownOptions: {
        external: isExternal,
        output: { format: 'es', entryFileNames: HOST_BUNDLE_FILE },
      },
    },
  });
}

function isMainExternal(id: string): boolean {
  return isNodeBuiltin(id) || id === 'electron';
}

/** 正式包把主进程的测试开关整个换成空的：在构建时就决定，不靠运行时判断（apps/desktop/src/test-hooks.ts）。 */
function withoutTestHooks(repository: string): Plugin {
  const testHooksFile = join(repository, TEST_HOOKS_SOURCE);
  return {
    name: 'openatelier-without-test-hooks',
    load: (id) => (id === testHooksFile ? NO_TEST_HOOKS_SOURCE : undefined),
  };
}

/**
 * 把 Mac 客户端的主进程打成 `<outDir>/main.js`，旁边拷一份 preload。`hasTestHooks` 跟 app.json 里的是同一个开关
 * （`package:app --test`）：不是测试包，主进程里就没有测试开关。
 */
export async function buildMainBundle(
  repository: string,
  outDir: string,
  hasTestHooks: boolean,
): Promise<void> {
  await build({
    configFile: false,
    root: repository,
    logLevel: 'warn',
    plugins: hasTestHooks ? [] : [withoutTestHooks(repository)],
    ssr: { noExternal: true, target: 'node' },
    build: {
      ssr: join(repository, MAIN_ENTRY),
      outDir,
      emptyOutDir: true,
      target: NODE_TARGET,
      minify: false,
      rolldownOptions: {
        external: isMainExternal,
        output: { format: 'es', entryFileNames: MAIN_BUNDLE_FILE },
      },
    },
  });
  copyFileSync(join(repository, PRELOAD), join(outDir, PRELOAD_FILE));
}
