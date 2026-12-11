/**
 * 每个插件一个发布单元（需求 0241，设计第 8.4、8.5 节）：大版本标签 `major/<插件 id>@`，路径规则按「会进包的文件」算，
 * 交给 `scripts/release/versions.ts` 的 `computeVersion` 算版本号。插件的构建工具（打包脚本、Vite）变了，所有插件都算改了。
 * 锁文件里这个插件的依赖变了也算（需求 0247）：路径规则表达不了，单元另带锁文件规则，见 `lockfile-footprint.ts`。
 * 跟软件的规则一样，一个大版本里不改；要改就同时打新的大版本标签。
 */
import { git } from '../release/repository-git.ts';
import {
  buildCommitOf,
  changesSince,
  isInUnit,
  type ReleaseUnit,
  unitVersionOf,
  versionCommitOf,
} from '../release/versions.ts';
import type { AppChange } from '@openatelier/protocol';

/** 这一版的版本号、构建信息、变更记录：调用方从 Git 历史算。 */
export interface PluginRelease {
  readonly version: string;
  readonly build: { readonly commit: string; readonly committedAt: string };
  readonly changes: readonly AppChange[];
}

/**
 * 插件的构建工具：改了它，每个插件都要重新构建、比指纹。sdk 也算（需求 0247）：产物清单里的接口级别、记录登记跑的都是构建时
 * 的 sdk，它一变指纹就变；不算的话插件版本号不涨，plan 判「没改」不构建，升接口级别时插件就发不出去。代价是 sdk 每改一次
 * 每个插件都涨号、多半构建完「不用发」（跳号），正确优先。测试、测试帮手照样不算（{@link NOT_PACKAGED}）。
 */
const PLUGIN_TOOLING = ['scripts/plugins/**', 'packages/sdk/src/**'] as const;
/** 锁文件里算成插件构建工具的包（在根 importer 里）：它们的解析变了，每个插件都算改了。 */
const PLUGIN_BUILD_PACKAGES = ['vite'] as const;

/** 插件目录里会进包的源文件（相对插件目录）：打包时入口引到的源文件也按它核，发布单元按它加前缀拼出来，只此一份。 */
const PACKAGED_SOURCES = [
  'plugin.json',
  'package.json',
  'src/**',
  'i18n/**',
  'assets/**',
  'LICENSE',
  'THIRD_PARTY_NOTICES.md',
] as const;

/** 不进包的：测试、测试帮手、说明。 */
const NOT_PACKAGED = [
  '**/*.test.*',
  '**/*.spec.*',
  '**/e2e/**',
  '**/testing/**',
  '**/testing.ts',
  '**/testing.tsx',
  '**/*-testing.ts',
  '**/*-testing.tsx',
  '**/README.md',
] as const;

/**
 * 插件目录里的这个文件（相对插件目录，用 `/`）会不会进包。入口引到了不进包的文件（测试帮手、`src/` 以外的代码），它的改动
 * 不涨号却改了指纹，打包要拦下（设计第 8.5 节）。
 */
export function isPackagedSource(relativePath: string): boolean {
  return isInUnit(relativePath, { include: PACKAGED_SOURCES, exclude: NOT_PACKAGED });
}

/**
 * 一个插件的发布单元。`root` 是插件目录相对仓库根的路径（用 `/`），比如 `plugins/demo-card`。
 */
export function pluginReleaseUnitOf(plugin: {
  readonly root: string;
  readonly id: string;
}): ReleaseUnit {
  const { root } = plugin;
  return {
    majorTagPrefix: `major/${plugin.id}@`,
    rules: {
      include: [...PACKAGED_SOURCES.map((pattern) => `${root}/${pattern}`), ...PLUGIN_TOOLING],
      exclude: [...NOT_PACKAGED],
    },
    lockfile: { importer: root, rootPackages: PLUGIN_BUILD_PACKAGES },
  };
}

/**
 * 当前检出构建出来的这个插件的版本号、构建信息、变更记录（设计第 8.4 节）：跟软件同一套算法，发布单元换成插件自己的。
 * 变更记录跟软件条目同一个写法（最新的在前，最多 50 条，版本号写成 beta 的）。
 * @throws 浅克隆、beta 和 release 上没有 alpha 分支的历史时
 */
export function pluginReleaseOf(
  repository: string,
  plugin: { readonly root: string; readonly id: string },
): PluginRelease {
  const { version, computed } = unitVersionOf(repository, pluginReleaseUnitOf(plugin));
  const commit = versionCommitOf(repository);
  return {
    version,
    build: {
      commit: buildCommitOf(repository),
      committedAt: git(repository, ['show', '-s', '--format=%cI', commit]).trim(),
    },
    changes: changesSince(computed, undefined),
  };
}
