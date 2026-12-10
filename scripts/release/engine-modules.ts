/**
 * 应用包里内部引擎的 node_modules（需求 0224）：引擎要从磁盘上找自己的包、用同一个程序起后台进程，不能编进 JS，
 * 所以照锁文件单独装一棵扁平的放进去。用不到的两样不进安装包（维护者 2026-12-10 定的瘦身，从源头不要）：
 * - Claude SDK 自带的 claude 原生程序（三百多兆）：仓库根的 pnpm-workspace.yaml 用 `ignoredOptionalDependencies`
 *   不装它，开发版也没有。claude 从 PATH 找，以后模型提供方配置文件可以指定本地命令的路径。
 * - node-pty 里别的平台的预编译文件：它运行时只按 `prebuilds/<平台>-<架构>` 加载本平台那一份，`third_party` 是
 *   Windows 的。pnpm 装包时没有按平台挑文件的设置，所以在拷进应用包这一步按 {@link EXCLUDED_FROM_PACKAGE} 不拷。
 */
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, readdirSync } from 'node:fs';
import { join, matchesGlob, relative } from 'node:path';
import { ENGINE_PLUGIN_PACKAGE } from '../lib/engine-declaration.ts';
import type { PackageCheck } from './package-checks.ts';

const CLAUDE_SDK = '@anthropic-ai/claude-agent-sdk';
/** Claude SDK 按平台带的 claude 原生程序包，名字是这个前缀加平台；一个都不该装。 */
const BUNDLED_CLAUDE_PREFIX = 'claude-agent-sdk-';
const CLAUDE_SDK_SCOPE = '@anthropic-ai';
const PTY = 'node-pty';
const PTY_PLATFORM = 'darwin-arm64';
const PTY_NATIVE_FILES = ['pty.node', 'spawn-helper'] as const;
const PTY_WINDOWS_ONLY = 'third_party';
const PACKAGE_MANIFEST = 'package.json';

/** 不拷进应用包的文件，相对 node_modules（为什么见文件开头）。 */
const EXCLUDED_FROM_PACKAGE: readonly string[] = [
  `${PTY}/prebuilds/!(${PTY_PLATFORM})`,
  `${PTY}/prebuilds/!(${PTY_PLATFORM})/**`,
  `${PTY}/${PTY_WINDOWS_ONLY}`,
  `${PTY}/${PTY_WINDOWS_ONLY}/**`,
];

export function isExcludedFromPackage(path: string): boolean {
  return EXCLUDED_FROM_PACKAGE.some((pattern) => matchesGlob(path, pattern));
}

/**
 * 照锁文件装内部引擎插件的生产依赖（扁平布局、不带符号链接），拷进 `target`，{@link EXCLUDED_FROM_PACKAGE} 里的不拷。
 */
export function deployEngineModules(
  repository: string,
  workDirectory: string,
  target: string,
): void {
  const deployDirectory = join(workDirectory, 'engine-deploy');
  execFileSync(
    'pnpm',
    [
      '--filter',
      ENGINE_PLUGIN_PACKAGE,
      'deploy',
      '--prod',
      '--config.node-linker=hoisted',
      deployDirectory,
    ],
    { cwd: repository, stdio: 'inherit' },
  );
  copyEngineModules(join(deployDirectory, 'node_modules'), target);
}

/** 把装好的 node_modules 拷进应用包，{@link EXCLUDED_FROM_PACKAGE} 里的不拷；符号链接原样拷。 */
export function copyEngineModules(source: string, target: string): void {
  cpSync(source, target, {
    recursive: true,
    verbatimSymlinks: true,
    filter: (path) => !isExcludedFromPackage(relative(source, path)),
  });
}

/**
 * 核应用包里的引擎 node_modules：不要的两样确实不在；引擎实际用到的都还在（引擎插件直接依赖的包、Claude SDK 的
 * JS 部分、node-pty 本平台的原生模块）。`engineDependencies` 是引擎插件直接依赖的引擎包。
 */
export function checkEngineModules(
  nodeModules: string,
  engineDependencies: readonly string[],
): PackageCheck[] {
  const scope = join(nodeModules, CLAUDE_SDK_SCOPE);
  const bundledClaudes = existsSync(scope)
    ? readdirSync(scope).filter((name) => name.startsWith(BUNDLED_CLAUDE_PREFIX))
    : [];
  const prebuilds = join(nodeModules, PTY, 'prebuilds');
  const platforms = existsSync(prebuilds) ? readdirSync(prebuilds) : [];
  const missingDependencies = [...engineDependencies, CLAUDE_SDK].filter(
    (name) => !existsSync(join(nodeModules, name, PACKAGE_MANIFEST)),
  );
  const missingPtyFiles = PTY_NATIVE_FILES.filter(
    (file) => !existsSync(join(prebuilds, PTY_PLATFORM, file)),
  );
  return [
    {
      item: 'Claude SDK 自带的 claude 没装',
      isPassed: bundledClaudes.length === 0,
      detail: bundledClaudes.join('、'),
    },
    {
      item: `node-pty 只留 ${PTY_PLATFORM}`,
      isPassed:
        platforms.length === 1 &&
        platforms[0] === PTY_PLATFORM &&
        !existsSync(join(nodeModules, PTY, PTY_WINDOWS_ONLY)),
      detail: platforms.join('、'),
    },
    {
      item: '引擎直接依赖的包和 Claude SDK 都在',
      isPassed: missingDependencies.length === 0,
      detail: missingDependencies.join('、'),
    },
    {
      item: `node-pty 的 ${PTY_PLATFORM} 原生模块在`,
      isPassed: missingPtyFiles.length === 0,
      detail: missingPtyFiles.join('、'),
    },
  ];
}
