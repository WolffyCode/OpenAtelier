import { bundledPluginsSchema, type SharedModuleName, z } from '@openatelier/sdk';
import react from '@vitejs/plugin-react';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  build,
  defineConfig,
  type HtmlTagDescriptor,
  type Plugin,
  type ResolvedConfig,
  type Rolldown,
} from 'vite';
import { appBuildInfoOf, appBuildInfoSource } from './src/boot/app-info.ts';
import { appearanceBootScript } from './src/boot/appearance-boot.ts';
import {
  importMapOf,
  isSharedModule,
  overlappingModules,
  PAGE_SHARED_MODULES,
  SHARED_DIRECTORY,
  SHARED_ENTRY_PREFIX,
  sharedEntrySource,
  sharedFileNameOf,
  sharedModuleOfFileName,
} from './src/boot/import-map.ts';
import {
  APP_INFO_FILE,
  type AppBuildInfo,
  RELEASE_KEYS_VARIABLE,
  type ReleaseKeys,
} from './src/desktop-bridge.ts';
import {
  APP_VERSION_MODULE,
  appVersionSource,
  BUNDLED_PLUGINS_MODULE,
  TEST_PLUGINS_MODULE,
  pluginTableSource,
  type PluginTableEntry,
} from './src/boot/plugin-tables.ts';

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const WEB_ROOT = fileURLToPath(new URL('.', import.meta.url));
const APP_VERSION_SCRIPT = join(REPO_ROOT, 'scripts', 'release', 'app-version.ts');
const BUNDLED_PLUGINS_FILE = join(REPO_ROOT, 'plugins', 'bundled.json');
const TEST_PLUGINS_DIR = join(REPO_ROOT, 'tests', 'fixtures', 'plugins');
const TEST_PLUGINS_FILE = join(TEST_PLUGINS_DIR, 'test-build.json');
const CLIENT_ENTRY = join('src', 'client', 'index.ts');
// Rollup 的约定：虚拟模块解析出来的 id 前面加 \0，别的插件就不会去碰它
const VIRTUAL_PREFIX = '\0';

// 测试构建当第三方装的夹具插件，和一开始停不停用
const testPluginsSchema = z.strictObject({
  formatVersion: z.literal(1),
  plugins: z.array(z.strictObject({ id: z.string(), isDisabled: z.boolean() })),
});

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8'));
}

// 插件目录：id 里 . 后面那段
function directoryOf(root: string, pluginId: string): string {
  const name = pluginId.slice(pluginId.indexOf('.') + 1);
  return join(root, name);
}

function hasClientHalf(directory: string): boolean {
  return existsSync(join(directory, CLIENT_ENTRY));
}

function tableEntryOf(
  directory: string,
  entry: Omit<PluginTableEntry, 'manifest' | 'packageName'>,
): PluginTableEntry {
  const packageJson = z
    .object({ name: z.string() })
    .parse(readJson(join(directory, 'package.json')));
  return {
    ...entry,
    manifest: readJson(join(directory, 'plugin.json')),
    packageName: packageJson.name,
  };
}

// 出厂清单里有前端半的插件：只有后台半的（引擎）由 host 装。打空壳版（`OPENATELIER_EMPTY_SHELL=1`，需求 0224）时
// 一个都不编进来，只验「0 个插件也能起来」
function bundledEntries(): PluginTableEntry[] {
  if (process.env.OPENATELIER_EMPTY_SHELL === '1') {
    return [];
  }
  const bundled = bundledPluginsSchema.parse(readJson(BUNDLED_PLUGINS_FILE));
  return bundled.plugins
    .map((plugin) => ({ plugin, directory: directoryOf(join(REPO_ROOT, 'plugins'), plugin.id) }))
    .filter(({ directory }) => hasClientHalf(directory))
    .map(({ plugin, directory }) =>
      tableEntryOf(directory, { id: plugin.id, role: plugin.role, isDisabled: false }),
    );
}

function testPluginEntries(): PluginTableEntry[] {
  const testBuild = testPluginsSchema.parse(readJson(TEST_PLUGINS_FILE));
  return testBuild.plugins.map((plugin) =>
    tableEntryOf(directoryOf(TEST_PLUGINS_DIR, plugin.id), {
      id: plugin.id,
      role: 'third-party',
      isDisabled: plugin.isDisabled,
    }),
  );
}

const releaseKeysSchema = z.strictObject({
  certificateSha1: z.string(),
  indexPublicKey: z.string(),
});

/**
 * 正式签名的包认的发版钥匙（需求 0225）：打包脚本读 signing.json，经 {@link RELEASE_KEYS_VARIABLE} 交过来；
 * 页面构建不自己读 signing.json，因为签不签名、用哪份 signing.json（测试包用测试钥匙）是打包时才定的。
 */
function releaseKeysOf(): ReleaseKeys | null {
  const text = process.env[RELEASE_KEYS_VARIABLE];
  return text === undefined ? null : releaseKeysSchema.parse(JSON.parse(text));
}

/**
 * 这次构建的版本和身份（需求 0182）：版本号按 Git 历史算（scripts/release/versions.ts）；打测试包时可以用
 * `OPENATELIER_APP_VERSION` 指定。测试构建（`--mode test`）和 `OPENATELIER_TEST_HOOKS=1` 打的包才认测试用的环境变量。
 */
function buildInfoOf(mode: string): AppBuildInfo {
  // 版本号的算法只在仓库脚本里一处，这里调它的命令拿（跟原来调 git 一样），不跨包引脚本
  const computed = z
    .object({ version: z.string(), commit: z.string() })
    .parse(JSON.parse(execFileSync(process.execPath, [APP_VERSION_SCRIPT], { encoding: 'utf8' })));
  return appBuildInfoOf({
    version: process.env.OPENATELIER_APP_VERSION ?? computed.version,
    commit: computed.commit,
    builtAt: new Date().toISOString(),
    hasTestHooks: mode === 'test' || process.env.OPENATELIER_TEST_HOOKS === '1',
    releaseKeys: releaseKeysOf(),
  });
}

// 出厂插件表、夹具插件表（仅测试构建有内容）、版本号由构建现生成，入口的源码里没有插件 id、不 import 插件包
function generatedModules(mode: string, info: AppBuildInfo): Plugin {
  const sources: Readonly<Record<string, () => string>> = {
    [BUNDLED_PLUGINS_MODULE]: () => pluginTableSource('bundledPlugins', bundledEntries()),
    [TEST_PLUGINS_MODULE]: () =>
      pluginTableSource('testPlugins', mode === 'test' ? testPluginEntries() : []),
    [APP_VERSION_MODULE]: () => appVersionSource(info.version),
  };
  return {
    name: 'openatelier-generated-modules',
    resolveId: (id) => (Object.hasOwn(sources, id) ? VIRTUAL_PREFIX + id : undefined),
    load: (id) => {
      const name = id.startsWith(VIRTUAL_PREFIX) ? id.slice(VIRTUAL_PREFIX.length) : undefined;
      return name === undefined ? undefined : sources[name]?.();
    },
  };
}

// app.json 跟页面产物放在一起，主进程从页面目录读它
function appInfoFile(info: AppBuildInfo): Plugin {
  return {
    name: 'openatelier-app-info',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: APP_INFO_FILE, source: appBuildInfoSource(info) });
    },
  };
}

// 首屏脚本要在样式和主脚本之前跑，所以内联、放在 <head> 最前面（需求 0103）
function appearanceBoot(): Plugin {
  return {
    name: 'openatelier-appearance-boot',
    transformIndexHtml: () => [
      { tag: 'script', children: appearanceBootScript(), injectTo: 'head-prepend' },
    ],
  };
}

// 共享模块按 import 条件解析到的文件是不是 CommonJS：.cjs，或者最近的 package.json 没写 "type": "module" 的 .js
function isCommonJs(fileUrl: string): boolean {
  const file = fileURLToPath(fileUrl);
  const extension = extname(file);
  if (extension !== '.js') {
    return extension === '.cjs';
  }
  let directory = dirname(file);
  while (!existsSync(join(directory, 'package.json'))) {
    const parent = dirname(directory);
    if (parent === directory) {
      throw new Error(`${file} 往上找不到 package.json，认不出是不是 CommonJS`);
    }
    directory = parent;
  }
  const packageJson = z
    .object({ type: z.string().optional() })
    .parse(readJson(join(directory, 'package.json')));
  return packageJson.type !== 'module';
}

// 共享入口的源码：CommonJS 包在 Node 里 require 一次读出导出名（需求 0237）。判格式用的是 Node 的解析（import 条件），
// 不是打包器的浏览器条件：现在表里的模块两边解析到同一种格式；以后加的模块要是 browser 条件指向另一种格式，这里会判错
function sharedSourceOf(name: SharedModuleName): string {
  if (!isCommonJs(import.meta.resolve(name))) {
    return sharedEntrySource(name);
  }
  const exportsObject: unknown = createRequire(import.meta.url)(name);
  return sharedEntrySource(name, Object.keys(Object(exportsObject)));
}

// 共享入口是虚拟模块：开发服务器和共享构建都用这一对钩子认它、给它源码
function sharedEntryHooks(): Pick<Plugin, 'resolveId' | 'load'> {
  const resolvedPrefix = VIRTUAL_PREFIX + SHARED_ENTRY_PREFIX;
  return {
    resolveId: (id) => (id.startsWith(SHARED_ENTRY_PREFIX) ? VIRTUAL_PREFIX + id : undefined),
    load: (id) => {
      const name = id.startsWith(resolvedPrefix)
        ? sharedModuleOfFileName(id.slice(resolvedPrefix.length))
        : undefined;
      return name === undefined ? undefined : sharedSourceOf(name);
    },
  };
}

// 开发模式：每个共享模块一个虚拟入口，<head> 里的 import map 指向 Vite 给它的地址（需求 0237）
function sharedModulesForDev(): Plugin {
  return {
    name: 'openatelier-shared-modules-dev',
    apply: 'serve',
    ...sharedEntryHooks(),
    transformIndexHtml: () => [
      {
        tag: 'script',
        attrs: { type: 'importmap' },
        // Vite 开发服务器把虚拟模块放在 /@id/ 下，\0 写成 __x00__
        children: importMapOf(
          (name) => `/@id/__x00__${SHARED_ENTRY_PREFIX}${sharedFileNameOf(name)}`,
        ),
        injectTo: 'head-prepend',
      },
    ],
  };
}

interface SharedBuild {
  readonly files: readonly (Rolldown.OutputChunk | Rolldown.OutputAsset)[];
  readonly moduleIds: readonly string[];
}

// 正式构建的共享模块：一次构建、每个共享模块一个入口，互相引用的部分落进共用的块，所以全局一份。只在内存里产出，
// 由页面构建一起写进 shared/
async function buildSharedModules(page: ResolvedConfig): Promise<SharedBuild> {
  const moduleIds: string[] = [];
  const entries: Plugin = {
    name: 'openatelier-shared-entries',
    ...sharedEntryHooks(),
    generateBundle() {
      moduleIds.push(...this.getModuleIds());
    },
  };
  const result = await build({
    configFile: false,
    root: WEB_ROOT,
    base: './',
    mode: page.mode,
    // 跟页面构建用同一个日志：页面构建静默时它也静默
    customLogger: page.logger,
    plugins: [entries],
    build: {
      write: false,
      // 共享这半跟页面用同样的构建选项；页面构建以后加了别的构建选项，要同步到这里
      minify: page.build.minify,
      target: page.build.target,
      sourcemap: page.build.sourcemap,
      rolldownOptions: {
        input: Object.fromEntries(
          PAGE_SHARED_MODULES.map((name) => [
            sharedFileNameOf(name),
            SHARED_ENTRY_PREFIX + sharedFileNameOf(name),
          ]),
        ),
        // 入口要原样保住导出：import map 按名字指过来，插件要什么就得有什么
        preserveEntrySignatures: 'strict',
        output: { entryFileNames: '[name].js', chunkFileNames: 'chunks/[name]-[hash].js' },
      },
    },
  });
  const outputs = (Array.isArray(result) ? result : [result]).filter(
    (output): output is Rolldown.RolldownOutput => 'output' in output,
  );
  return { files: outputs.flatMap((output) => output.output), moduleIds };
}

// 共享构建产出的样式（ui 组件的）挂在页面上，不然经共享模块用的组件没有样式
function sharedHeadTags(shared: SharedBuild): HtmlTagDescriptor[] {
  const styles = shared.files.filter((file) => file.fileName.endsWith('.css'));
  return [
    {
      tag: 'script',
      attrs: { type: 'importmap' },
      children: importMapOf((name) => `./${SHARED_DIRECTORY}/${sharedFileNameOf(name)}.js`),
      injectTo: 'head-prepend',
    },
    ...styles.map((file): HtmlTagDescriptor => ({
      tag: 'link',
      attrs: { rel: 'stylesheet', href: `./${SHARED_DIRECTORY}/${file.fileName}` },
      injectTo: 'head-prepend',
    })),
  ];
}

// 正式构建：页面自己的代码也经 import map 取共享模块（设成 external），共享模块另行构建进 shared/；两边打进了同一个模块就构建
// 失败（需求 0237）
function sharedModulesForBuild(): Plugin {
  let page: ResolvedConfig | undefined;
  let shared: SharedBuild | undefined;
  const requireShared = (): SharedBuild => {
    if (shared === undefined) {
      throw new Error('共享模块还没构建');
    }
    return shared;
  };
  return {
    name: 'openatelier-shared-modules-build',
    apply: 'build',
    // 在 Vite 自己解析之前认出共享模块
    enforce: 'pre',
    // 不用 external 选项：页面里的 CommonJS 代码 require 共享模块时，external 会被换成浏览器里没有的 require 垫片，构建能过、
    // 运行时才报错。所以按导入的方式分开：import 的设成 external，require 的直接构建失败
    resolveId(source, importer, options) {
      if (!isSharedModule(source)) {
        return undefined;
      }
      if (options.kind === 'require-call') {
        this.error(
          `${importer ?? '入口'} 用 require 引了共享模块 ${source}：页面构建里它会变成浏览器里没有的 require 垫片，运行时才报错`,
        );
      }
      return { id: source, external: true };
    },
    configResolved: (config) => {
      page = config;
    },
    async buildStart() {
      if (page === undefined) {
        throw new Error('页面构建的配置还没定');
      }
      shared = await buildSharedModules(page);
    },
    transformIndexHtml: () => sharedHeadTags(requireShared()),
    generateBundle() {
      const built = requireShared();
      for (const file of built.files) {
        const source = file.type === 'chunk' ? file.code : file.source;
        this.emitFile({ type: 'asset', fileName: `${SHARED_DIRECTORY}/${file.fileName}`, source });
      }
      const overlap = overlappingModules(this.getModuleIds(), built.moduleIds);
      if (overlap.length > 0) {
        this.error(`页面构建和共享构建都打进了这些模块，页面上会有两份：${overlap.join('、')}`);
      }
    },
  };
}

export default defineConfig(({ mode }) => {
  const info = buildInfoOf(mode);
  return {
    // 都往 <head> 最前面放的，排在后面的插件放得更靠前：首屏脚本要在共享模块的样式之前，所以排在它们后面
    plugins: [
      generatedModules(mode, info),
      appInfoFile(info),
      sharedModulesForDev(),
      sharedModulesForBuild(),
      appearanceBoot(),
      react(),
    ],
    // 用相对路径引用资源，Mac 客户端从本地文件加载构建产物时才找得到
    base: './',
  };
});
