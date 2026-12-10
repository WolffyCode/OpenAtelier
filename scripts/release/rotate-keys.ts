/**
 * 换一种钥匙（证书丢了或泄露了、清单私钥丢了或泄露了）：
 * `pnpm release:rotate-keys <certificates|index-keys> <旧映像的挂载点> <新的空映像的挂载点>`。
 * 旧映像里这一种的备用接班当现用、再生成一把新的备用，另一种原样拷过去；屏幕上打印新的公开部分，
 * 原样存成 `scripts/release/signing.json`。步骤见 docs/releasing.md 的「换钥匙」。
 */
import { resolve } from 'node:path';
import { formatSigningConfig, isKeyKind, rotateSigningKeys } from './signing-keys.ts';

const USAGE_ERROR = 2;

const [, , kind, from, to] = process.argv;
if (kind === undefined || !isKeyKind(kind) || from === undefined || to === undefined) {
  console.error(
    '用法：pnpm release:rotate-keys <certificates|index-keys> <旧映像的挂载点> <新的空映像的挂载点>',
  );
  process.exit(USAGE_ERROR);
}
const directory = resolve(to);
const config = rotateSigningKeys({ kind, from: resolve(from), to: directory });
console.log(
  `换好的钥匙在 ${directory}：${kind} 的备用已接班，新的备用已生成，另一种原样拷了过来。`,
);
console.log('下面是新的公开部分，存成 scripts/release/signing.json：\n');
console.log(formatSigningConfig(config));
