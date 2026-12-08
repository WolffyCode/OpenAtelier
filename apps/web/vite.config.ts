import { bundledPluginsSchema, fullVersionOf, releaseChannelOfBranch, z } from '@openatelier/sdk';
import react from '@vitejs/plugin-react';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import { appearanceBootScript } from './src/boot/appearance-boot.ts';
import {
  APP_VERSION_MODULE,
  appVersionSource,
  BUNDLED_PLUGINS_MODULE,
  TEST_PLUGINS_MODULE,
  pluginTableSource,
  type PluginTableEntry,
} from './src/boot/plugin-tables.ts';

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const BUNDLED_PLUGINS_FILE = join(REPO_ROOT, 'plugins', 'bundled.json');
const TEST_PLUGINS_DIR = join(REPO_ROOT, 'tests', 'fixtures', 'plugins');
const TEST_PLUGINS_FILE = join(TEST_PLUGINS_DIR, 'test-build.json');
const CLIENT_ENTRY = join('src', 'client', 'index.ts');
const COMMIT_LENGTH = 8;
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

// 出厂清单里有前端半的插件：只有后台半的（引擎）由 host 装
function bundledEntries(): PluginTableEntry[] {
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

// 拿不到（不在 Git 仓库里、分离的 HEAD）时是 null
function gitOutput(args: readonly string[]): string | null {
  try {
    const output = execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8' }).trim();
    return output === '' || output === 'HEAD' ? null : output;
  } catch {
    // 构建不依赖 Git：没有就按本机构建算 alpha、不带提交号
    return null;
  }
}

/** 软件的完整版本号：根 package.json 的三段 + 按构建所在分支定的通道 + 提交号（需求 0106）。 */
function appVersion(): string {
  const root = z.object({ version: z.string() }).parse(readJson(join(REPO_ROOT, 'package.json')));
  const channel = releaseChannelOfBranch(gitOutput(['rev-parse', '--abbrev-ref', 'HEAD']));
  const build = gitOutput(['rev-parse', `--short=${String(COMMIT_LENGTH)}`, 'HEAD']);
  return fullVersionOf(root.version, { channel, build });
}

// 出厂插件表、夹具插件表（仅测试构建有内容）、版本号由构建现生成，入口的源码里没有插件 id、不 import 插件包
function generatedModules(mode: string): Plugin {
  const sources: Readonly<Record<string, () => string>> = {
    [BUNDLED_PLUGINS_MODULE]: () => pluginTableSource('bundledPlugins', bundledEntries()),
    [TEST_PLUGINS_MODULE]: () =>
      pluginTableSource('testPlugins', mode === 'test' ? testPluginEntries() : []),
    [APP_VERSION_MODULE]: () => appVersionSource(appVersion()),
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

// 首屏脚本要在样式和主脚本之前跑，所以内联、放在 <head> 最前面（需求 0103）
function appearanceBoot(): Plugin {
  return {
    name: 'openatelier-appearance-boot',
    transformIndexHtml: () => [
      { tag: 'script', children: appearanceBootScript(), injectTo: 'head-prepend' },
    ],
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [generatedModules(mode), appearanceBoot(), react()],
  // 用相对路径引用资源，Mac 客户端从本地文件加载构建产物时才找得到
  base: './',
}));
