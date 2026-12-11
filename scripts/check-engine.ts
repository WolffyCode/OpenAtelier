/**
 * 引擎这一套测试（引擎契约测试和对话主链路验收，需求 0017、0021）的入口，先拿机器级的锁（scripts/lib/machine-lock.ts）。
 *
 * - 不带参数：对着装好的引擎跑 vitest.engine.config.ts。
 * - `--engine-version <版本或标签>`：在临时 worktree 里把引擎插件依赖的引擎包都换成 npm 上那个版本、装好，
 *   先做类型检查（引擎客户端的接口变了在这一步报），再跑整套测试，最后删掉临时 worktree。
 *   仓库里的文件不变；跑的是当前提交的代码。哪些包是引擎的，从引擎插件的声明读。
 * - `--engine-tarballs <目录>`：同上，引擎换成目录里用 `npm pack` 打好的包（比如从上游还没发版的代码打的），
 *   所有引擎包（包括间接依赖的）都经 pnpm 的 overrides 钉到这些本地包上。
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { ENGINE_PLUGIN_DIR, readEngineDeclaration } from './lib/engine-declaration.ts';
import {
  allowedBuildPackages,
  engineTargetForTarballs,
  engineTargetForVersion,
  pinEngineDependencies,
  withEngineOverrides,
  type EngineTarball,
  type EngineTarget,
} from './lib/engine-contract.ts';
import { describeQueue, holdMachineLock } from './lib/machine-lock.ts';
import { isPendingPath } from './lib/pending-plugins.ts';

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

function prepareWorktree(directory: string, target: EngineTarget): boolean {
  if (!runStep('建临时 worktree', ['git', 'worktree', 'add', '--detach', directory, 'HEAD'], '.')) {
    return false;
  }
  const manifestPath = join(directory, ENGINE_PLUGIN_DIR, 'package.json');
  writeFileSync(
    manifestPath,
    pinEngineDependencies(readFileSync(manifestPath, 'utf8'), target.dependencies),
  );
  // 不跑仓库的 prepare：它会把共用的 Git 钩子里 lefthook 的路径写成这个临时目录，删掉后钩子就找不到它。
  // 所以装的时候跳过所有安装脚本，再只重建 allowBuilds 放行的包（rebuild --pending 会把根的 prepare 也跑了）
  const workspacePath = join(directory, 'pnpm-workspace.yaml');
  const workspaceYaml = readFileSync(workspacePath, 'utf8');
  if (Object.keys(target.overrides).length > 0) {
    writeFileSync(workspacePath, withEngineOverrides(workspaceYaml, target.overrides));
  }
  return (
    runStep(
      `装引擎 ${target.version}`,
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

// 打好的包里的 package.json 在 package/ 下
function readTarball(path: string): EngineTarball {
  const text = execFileSync('tar', ['-xOzf', path, 'package/package.json'], { encoding: 'utf8' });
  const manifest: unknown = JSON.parse(text);
  const name: unknown = Reflect.get(Object(manifest), 'name');
  const version: unknown = Reflect.get(Object(manifest), 'version');
  if (typeof name !== 'string' || typeof version !== 'string') {
    throw new Error(`${path} 里的 package.json 没有包名或版本`);
  }
  return { name, version, path };
}

function readTarballs(directory: string): EngineTarball[] {
  const absolute = resolve(directory);
  return readdirSync(absolute)
    .filter((file) => file.endsWith('.tgz'))
    .map((file) => readTarball(join(absolute, file)));
}

/** 在临时 worktree 里把引擎换成 target：装好、做类型检查、跑整套测试，最后删掉 worktree。 */
function runAgainst(target: EngineTarget, source: string): boolean {
  const packages = Object.keys(target.dependencies).join('、');
  console.log(`对着引擎 ${target.version}（${source}）跑契约测试和主链路验收：${packages}`);
  const directory = mkdtempSync(join(tmpdir(), 'oa-engine-version-'));
  try {
    return (
      prepareWorktree(directory, target) &&
      runStep(
        '客户端接口（类型检查）',
        ['pnpm', 'exec', 'tsc', '-p', 'tsconfig.host.json'],
        directory,
      ) &&
      runStep(`引擎 ${target.version} 的契约测试和主链路验收`, ENGINE_SUITE, directory)
    );
  } finally {
    spawnSync('git', ['worktree', 'remove', '--force', directory], { stdio: 'inherit' });
    rmSync(directory, { recursive: true, force: true });
  }
}

const { values } = parseArgs({
  options: { 'engine-version': { type: 'string' }, 'engine-tarballs': { type: 'string' } },
});
const versionSpec = values['engine-version'];
const tarballDirectory = values['engine-tarballs'];
if (versionSpec !== undefined && tarballDirectory !== undefined) {
  console.error('--engine-version 和 --engine-tarballs 只能给一个');
  process.exit(1);
}

// 拿锁之前先把要换成什么定下来：参数不对、包不全时不用排队就报错
function selectedTarget(): { readonly target: EngineTarget; readonly source: string } | undefined {
  const engine = readEngineDeclaration();
  if (versionSpec !== undefined) {
    const version = resolveEngineVersion(engine.pluginDependencies, versionSpec);
    return {
      target: engineTargetForVersion(engine.pluginDependencies, version),
      source: versionSpec,
    };
  }
  if (tarballDirectory !== undefined) {
    const target = engineTargetForTarballs(readTarballs(tarballDirectory), engine);
    return { target, source: tarballDirectory };
  }
  return undefined;
}

// 引擎还在待改造名单里（需求 0242）：冻结着、不加载，契约测试跑不起来，也不该跑
if (isPendingPath(ENGINE_PLUGIN_DIR)) {
  console.log(
    '引擎还没改造（在待改造名单 scripts/lib/pending-plugins.ts 里），跳过引擎契约测试和主链路验收',
  );
  process.exit(0);
}

const selection = selectedTarget();
const release = await holdMachineLock({
  label:
    selection === undefined
      ? 'pnpm check:engine'
      : `pnpm check:engine（引擎 ${selection.target.version}，${selection.source}）`,
  onWait: (queue) => console.log(describeQueue(queue)),
});
let isPassed = false;
try {
  isPassed =
    selection === undefined
      ? runStep('引擎契约测试和主链路验收', ENGINE_SUITE, '.')
      : runAgainst(selection.target, selection.source);
} finally {
  release();
}
process.exit(isPassed ? 0 : 1);
