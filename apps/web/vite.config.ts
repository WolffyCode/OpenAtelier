import { bundledPluginsSchema, z } from '@openatelier/sdk';
import react from '@vitejs/plugin-react';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import { appBuildInfoOf, appBuildInfoSource } from './src/boot/app-info.ts';
import { appearanceBootScript } from './src/boot/appearance-boot.ts';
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

export default defineConfig(({ mode }) => {
  const info = buildInfoOf(mode);
  return {
    plugins: [generatedModules(mode, info), appInfoFile(info), appearanceBoot(), react()],
    // 用相对路径引用资源，Mac 客户端从本地文件加载构建产物时才找得到
    base: './',
  };
});
