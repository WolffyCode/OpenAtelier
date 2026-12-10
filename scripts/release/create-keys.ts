/**
 * 生成发版用的钥匙（维护者在自己的 Mac 上跑一次）：`pnpm release:create-keys <加密映像的挂载点>`。
 * 私钥只写进那个目录；屏幕上打印的是要进仓库的公开部分，原样存成 `scripts/release/signing.json`。
 * 步骤和备份见 docs/releasing.md。
 */
import { resolve } from 'node:path';
import { createSigningKeys, formatSigningConfig } from './signing-keys.ts';

const USAGE_ERROR = 2;

const target = process.argv[2];
if (target === undefined) {
  console.error('用法：pnpm release:create-keys <加密磁盘映像的挂载点>');
  process.exit(USAGE_ERROR);
}
const directory = resolve(target);
const config = createSigningKeys(directory);
console.log(`钥匙已生成在 ${directory}（certificates/、index-keys/ 下现用、备用各一把）。`);
console.log('下面是要进仓库的公开部分，存成 scripts/release/signing.json：\n');
console.log(formatSigningConfig(config));
