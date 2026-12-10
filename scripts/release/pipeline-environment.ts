/**
 * 发布流水线各步脚本共用的运行环境（需求 0184）：仓库在哪、发到 GitHub 上哪个仓库、发布开关、怎么把结果交给工作流。
 * 工作流和脚本之间只经过这里列的环境变量，`publish-beta.yml` 的结构单测也按这些名字核。
 */
import { appendFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { TrustedIndexKey } from '@openatelier/host-core/release-signing';
import { readSigningConfig, SIGNING_CONFIG_FILE } from './signing-keys.ts';

export const REPOSITORY_ROOT = resolve(import.meta.dirname, '..', '..');
const SIGNING_CONFIG = resolve(import.meta.dirname, SIGNING_CONFIG_FILE);
const ENABLED = 'true';

/** 工作流交给脚本的环境变量。 */
export const PIPELINE_ENV = {
  /** GitHub 自带：`owner/name`。 */
  repository: 'GITHUB_REPOSITORY',
  /** GitHub 自带：步骤输出写到这个文件里。 */
  stepOutputs: 'GITHUB_OUTPUT',
  /** 仓库变量 `OA_PUBLISH_ENABLED` 原样传进来。 */
  publishEnabled: 'OA_PUBLISH_ENABLED',
  /** 手动触发时选的 dry-run。 */
  dryRun: 'OA_DRY_RUN',
  /** 清单私钥（PEM），只给签总清单那一步。 */
  indexSigningKey: 'OA_INDEX_SIGNING_KEY',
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

/** 发布开关开着、又不是手动选的 dry-run：只有这时才建、改、删 release。 */
export function isPublishingEnabled(): boolean {
  const isEnabled = process.env[PIPELINE_ENV.publishEnabled] === ENABLED;
  const isDryRun = process.env[PIPELINE_ENV.dryRun] === ENABLED;
  return isEnabled && !isDryRun;
}

/** 软件认的清单公钥，只从 `signing.json` 读。 */
export function trustedIndexKeys(): TrustedIndexKey[] {
  return readSigningConfig(SIGNING_CONFIG).indexKeys.map(({ keyId, publicKey }) => ({
    keyId,
    publicKey,
  }));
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
