/**
 * 测试专用（需求 0255）：用测试钥匙签一份总清单，给 testkit 的假插件市场（`plugin-market.ts`）用；testkit 不能 import host-core，
 * 起子进程调它。签法跟流水线的 `sign-index.ts` 同一个函数，只是不核仓库里的正式公钥。
 * 用法：`node scripts/plugins/testing/sign-index-fixture.ts <总清单> --sign-key-file <PEM> --out <签名文件>`。
 */
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { signIndex } from '@openatelier/host-core/release-signing';
import { runStep } from '../../release/pipeline-environment.ts';

const USAGE =
  '用法：node scripts/plugins/testing/sign-index-fixture.ts <总清单> --sign-key-file <PEM> --out <签名文件>';

await runStep('用测试钥匙签总清单', async () => {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { 'sign-key-file': { type: 'string' }, out: { type: 'string' } },
  });
  const [indexFile] = positionals;
  const keyFile = values['sign-key-file'];
  if (
    indexFile === undefined ||
    positionals.length !== 1 ||
    keyFile === undefined ||
    values.out === undefined
  ) {
    throw new Error(USAGE);
  }
  const indexBytes = await readFile(resolve(indexFile));
  const privateKeyPem = await readFile(resolve(keyFile), 'utf8');
  await writeFile(resolve(values.out), signIndex(indexBytes, privateKeyPem));
});
