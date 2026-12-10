/**
 * 生成发版用的钥匙（维护者跑一次，需求 0232）：`pnpm release:create-keys`。生成一张证书和一把清单钥匙，私钥经 gh 直接写进
 * GitHub `publish` 环境的机密、本机不留；公开的部分写成 `scripts/release/signing.json`，照常提交。步骤见 docs/releasing.md。
 */
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { RELEASE_REPOSITORY } from '@openatelier/protocol';
import {
  createSigningKeys,
  formatSigningConfig,
  PUBLISH_ENVIRONMENT,
  type PublishSecrets,
  SIGNING_CONFIG_FILE,
} from './signing-keys.ts';

const FAILED = 1;
const TARGET = ['--env', PUBLISH_ENVIRONMENT, '--repo', RELEASE_REPOSITORY];

function isNamedEntry(entry: unknown): entry is { name: string } {
  return (
    typeof entry === 'object' && entry !== null && typeof Reflect.get(entry, 'name') === 'string'
  );
}

const githubSecrets: PublishSecrets = {
  listNames() {
    const output = execFileSync('gh', ['secret', 'list', ...TARGET, '--json', 'name'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    const entries: unknown = JSON.parse(output);
    if (!Array.isArray(entries) || !entries.every(isNamedEntry)) {
      throw new Error('gh secret list 的输出认不出');
    }
    return entries.map((entry) => entry.name);
  },
  set(name, value) {
    // 值经标准输入交给 gh，不上命令行、不落盘
    execFileSync('gh', ['secret', 'set', name, ...TARGET], {
      input: value,
      stdio: ['pipe', 'inherit', 'inherit'],
    });
    console.log(`已写进 GitHub 的 ${PUBLISH_ENVIRONMENT} 环境：${name}`);
  },
};

try {
  const config = createSigningKeys(join(import.meta.dirname, SIGNING_CONFIG_FILE), githubSecrets);
  console.log(`\n公开的部分已写进 scripts/release/${SIGNING_CONFIG_FILE}，照常提交：\n`);
  console.log(formatSigningConfig(config));
} catch (error) {
  console.error(`没生成成：${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = FAILED;
}
