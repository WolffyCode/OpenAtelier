/**
 * 核一份钥匙备份（每半年演练一次）：`pnpm release:check-keys <加密映像的挂载点>`。
 * 每把私钥都要能用，而且跟仓库 `scripts/release/signing.json` 里的公开部分对得上；有一项不过就以 1 退出。
 */
import { join, resolve } from 'node:path';
import { checkSigningKeys, readSigningConfig, SIGNING_CONFIG_FILE } from './signing-keys.ts';

const USAGE_ERROR = 2;
const FAILED = 1;

const target = process.argv[2];
if (target === undefined) {
  console.error('用法：pnpm release:check-keys <加密磁盘映像的挂载点>');
  process.exit(USAGE_ERROR);
}
const config = readSigningConfig(join(import.meta.dirname, SIGNING_CONFIG_FILE));
const checks = checkSigningKeys(resolve(target), config, new Date());
for (const check of checks) {
  const mark = check.isPassed ? '通过' : '失败';
  const detail = check.detail === '' ? '' : `（${check.detail}）`;
  console.log(`${mark}  ${check.role}  ${check.item}${detail}`);
}
const failedCount = checks.filter((check) => !check.isPassed).length;
if (failedCount > 0) {
  console.error(
    `\n${String(failedCount)} 项没过：先别动 GitHub 里的机密，照 docs/releasing.md 的「换钥匙」处理`,
  );
  process.exit(FAILED);
}
console.log('\n全部通过：这份备份能用，跟仓库里的公开部分对得上。');
