/**
 * 引擎这一套测试（引擎契约测试和对话主链路验收，需求 0017、0021）的入口，先拿机器级的锁（scripts/lib/machine-lock.ts）。
 *
 * - 不带参数：对着装好的引擎跑 vitest.engine.config.ts。
 * - `--engine-version <版本或标签>`：在临时 worktree 里把引擎插件依赖的引擎包都换成 npm 上那个版本、装好，
 *   先做类型检查（引擎客户端的接口变了在这一步报），再跑整套测试，最后删掉临时 worktree。
 *   仓库里的文件不变；跑的是当前提交的代码。哪些包是引擎的，从引擎插件的声明读。
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { ENGINE_PLUGIN_DIR, readEngineDeclaration } from './lib/engine-declaration.ts';
import { allowedBuildPackages, pinEngineVersion } from './lib/engine-contract.ts';
import { describeHolder, holdMachineLock } from './lib/machine-lock.ts';

const ENGINE_SUITE = ['pnpm', 'exec', 'vitest', 'run', '--config', 'vitest.engine.config.ts'];
const EXACT_VERSION_PATTERN = /^\d+\.\d+\.\d+(-[\w.]+)?$/;

/** 跑一步，输出直接给终端；commandLine 的第一项是命令。 */
function runStep(name: string, commandLine: readonly string[], cwd: string): boolean {
  const [command = '', ...args] = commandLine;
  console.log(`\n──── ${name} ────`);
  const result = spawnSync(command, args, { cwd, stdio: 'inherit' });
  if (result.status !== 0) {
    console.error(`\n${name}没通过（${commandLine.join(' ')}）`);
  }
  return result.status === 0;
}

// 标签（latest）或范围解析成一个精确版本；引擎的几个包必须都有这个版本
function resolveEngineVersion(enginePackages: readonly string[], spec: string): string {
  const versions = enginePackages.map((name) => {
    const output = execFileSync('npm', ['view', `${name}@${spec}`, 'version'], {
      encoding: 'utf8',
    });
    return output.trim().split('\n').at(-1)?.split(' ').at(-1)?.replaceAll("'", '') ?? '';
  });
  const [version] = versions;
  const isExact = version !== undefined && EXACT_VERSION_PATTERN.test(version);
  if (!isExact || versions.some((other) => other !== version)) {
    throw new Error(`${spec} 在引擎的几个包上解析出的版本不一致或不存在：${versions.join('、')}`);
  }
  return version;
}

function prepareWorktree(
  directory: string,
  version: string,
  enginePackages: readonly string[],
): boolean {
  if (!runStep('建临时 worktree', ['git', 'worktree', 'add', '--detach', directory, 'HEAD'], '.')) {
    return false;
  }
  const manifestPath = join(directory, ENGINE_PLUGIN_DIR, 'package.json');
  writeFileSync(
    manifestPath,
    pinEngineVersion(readFileSync(manifestPath, 'utf8'), enginePackages, version),
  );
  // 不跑仓库的 prepare：它会把共用的 Git 钩子里 lefthook 的路径写成这个临时目录，删掉后钩子就找不到它。
  // 所以装的时候跳过所有安装脚本，再只重建 allowBuilds 放行的包（rebuild --pending 会把根的 prepare 也跑了）
  const workspaceYaml = readFileSync(join(directory, 'pnpm-workspace.yaml'), 'utf8');
  return (
    runStep(
      `装引擎 ${version}`,
      ['pnpm', 'install', '--no-frozen-lockfile', '--ignore-scripts'],
      directory,
    ) &&
    runStep(
      '构建要安装脚本的依赖',
      ['pnpm', 'rebuild', '-r', ...allowedBuildPackages(workspaceYaml)],
      directory,
    ) &&
    runStep('编译 vendor/cordis', ['pnpm', 'run', 'build:vendor'], directory)
  );
}

function runAgainstVersion(spec: string): boolean {
  const enginePackages = readEngineDeclaration().pluginDependencies;
  const version = resolveEngineVersion(enginePackages, spec);
  console.log(`对着引擎 ${version}（${spec}）跑契约测试：${enginePackages.join('、')}`);
  const directory = mkdtempSync(join(tmpdir(), 'oa-engine-version-'));
  try {
    return (
      prepareWorktree(directory, version, enginePackages) &&
      runStep(
        '客户端接口（类型检查）',
        ['pnpm', 'exec', 'tsc', '-p', 'tsconfig.host.json'],
        directory,
      ) &&
      runStep(`引擎 ${version} 的契约测试和主链路验收`, ENGINE_SUITE, directory)
    );
  } finally {
    spawnSync('git', ['worktree', 'remove', '--force', directory], { stdio: 'inherit' });
    rmSync(directory, { recursive: true, force: true });
  }
}

const { values } = parseArgs({ options: { 'engine-version': { type: 'string' } } });
const spec = values['engine-version'];
const release = await holdMachineLock({
  label: spec === undefined ? 'pnpm check:engine' : `pnpm check:engine --engine-version ${spec}`,
  onWait: (holder) => console.log(describeHolder(holder)),
});
let isPassed = false;
try {
  isPassed =
    spec === undefined
      ? runStep('引擎契约测试和主链路验收', ENGINE_SUITE, '.')
      : runAgainstVersion(spec);
} finally {
  release();
}
process.exit(isPassed ? 0 : 1);
