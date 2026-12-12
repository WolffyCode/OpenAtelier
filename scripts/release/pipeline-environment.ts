/**
 * 发布流水线各步脚本共用的运行环境（需求 0184）：仓库在哪、发到 GitHub 上哪个仓库、发布开关、怎么把结果交给工作流。
 * 工作流和脚本之间只经过这里列的环境变量，`publish-beta.yml` 的结构单测也按这些名字核。
 */
import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { RELEASE_REPOSITORY } from '@openatelier/protocol';
import { readSigningConfig, SIGNING_CONFIG_FILE } from './signing-keys.ts';

export const REPOSITORY_ROOT = resolve(import.meta.dirname, '..', '..');
const SIGNING_CONFIG = resolve(import.meta.dirname, SIGNING_CONFIG_FILE);
const ENABLED = 'true';

/** 工作流交给脚本的环境变量。 */
export const PIPELINE_ENV = {
  /** GitHub 自带：`owner/name`。 */
  repository: 'GITHUB_REPOSITORY',
  /** GitHub 自带：触发这次运行的分支名。 */
  branch: 'GITHUB_REF_NAME',
  /** GitHub 自带：步骤输出写到这个文件里。 */
  stepOutputs: 'GITHUB_OUTPUT',
  /** 仓库变量 `OA_PUBLISH_ENABLED` 原样传进来。 */
  publishEnabled: 'OA_PUBLISH_ENABLED',
  /** 手动触发时选的 dry-run。 */
  dryRun: 'OA_DRY_RUN',
  /** plan job 输出的 `plan.json` 的 sha256（需求 0247）。 */
  planSha256: 'OA_PLAN_SHA256',
  /** 软件 build job 输出的打包结果 `result.json` 的 sha256（需求 0247）。 */
  appResultSha256: 'OA_APP_RESULT_SHA256',
  /**
   * 插件签名那一步的结果（`success`、`failure`、`skipped`……，需求 0268 一审 S4）：有一个没签成，插件这次一个都不发，种子就不能
   * 带这次签的版本。
   */
  signPluginResult: 'OA_SIGN_PLUGIN_RESULT',
} as const;

/**
 * @throws 没有这个环境变量、或者是空的时
 */
export function requireEnvironment(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') {
    throw new Error(`缺环境变量 ${name}`);
  }
  return value;
}

/**
 * 读出环境变量后马上从 `process.env` 删掉：私钥这类东西读一次就够，之后这个进程里再起的东西（子进程、晚加载的模块）看不到。
 * @throws 没有这个环境变量、或者是空的时
 */
export function takeEnvironment(name: string): string {
  const value = requireEnvironment(name);
  Reflect.deleteProperty(process.env, name);
  return value;
}

/**
 * 核上一个 job 经产物交来的文件就是它当时写的那一份（需求 0247 一审 M2）：sha256 要跟 job 输出带来的、放在环境变量
 * `sha256Variable` 里的一样。产物能被同一次运行里别的 job 删掉重传（跑插件代码的 job 有可能拿到运行的令牌），job 输出只有
 * 写它的那个 job 改得了。zip 不另核：打包结果里写着它的 sha256，`zipBesideResult` 照它核。
 * @throws 没有这个环境变量、文件读不出、sha256 对不上时
 */
export function verifyPassedFile(file: string, sha256Variable: string): void {
  const expected = requireEnvironment(sha256Variable);
  const actual = createHash('sha256').update(readFileSync(file)).digest('hex');
  if (actual !== expected) {
    throw new Error(
      `${file} 跟 job 输出记的 sha256 对不上：不是这次运行里写它的 job 交出来的那一份`,
    );
  }
}

/** 发布开关开着、又不是手动选的 dry-run：只有这时才建、改、删 release。 */
export function isPublishingEnabled(): boolean {
  const isEnabled = process.env[PIPELINE_ENV.publishEnabled] === ENABLED;
  const isDryRun = process.env[PIPELINE_ENV.dryRun] === ENABLED;
  return isEnabled && !isDryRun;
}

/** 软件认的那一把清单公钥，只从 `signing.json` 读。 */
export function indexPublicKey(): string {
  return readSigningConfig(SIGNING_CONFIG).indexPublicKey;
}

/**
 * 发布到哪个仓库：就是软件认的那一个（`RELEASE_REPOSITORY`）。别的仓库（比如 fork）里跑这条流水线直接失败，
 * 不发一份装好的软件不认的总清单。
 * @throws 工作流不是在这个仓库里跑时
 */
export function releaseRepository(): string {
  const running = requireEnvironment(PIPELINE_ENV.repository);
  if (running !== RELEASE_REPOSITORY) {
    throw new Error(`发布流水线只在 ${RELEASE_REPOSITORY} 里跑，现在在 ${running}`);
  }
  return RELEASE_REPOSITORY;
}

/** 写步骤输出给后面的 `if:` 用；不在工作流里（本机试跑）时只打印。 */
export function writeStepOutputs(outputs: Readonly<Record<string, string>>): void {
  const lines = Object.entries(outputs).map(([name, value]) => `${name}=${value}`);
  const file = process.env[PIPELINE_ENV.stepOutputs];
  if (file === undefined || file === '') {
    console.log(lines.join('\n'));
    return;
  }
  appendFileSync(file, `${lines.join('\n')}\n`);
}

/** 脚本入口统一的收尾：出错时打印原因、以 1 退出。 */
export async function runStep(name: string, step: () => Promise<void>): Promise<void> {
  try {
    await step();
  } catch (error) {
    console.error(`\n${name}失败：${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
