/**
 * `pnpm sign:plugin <包>`（需求 0241，设计第 10.7 节）：给 `pnpm package:plugin` 打出来的包签名，签好的包原地换掉它。
 * 私钥 `OA_INDEX_SIGNING_KEY`（只在 GitHub 的 `publish` 环境里有，跟总清单同一把）一开头就读出来、从环境变量里删掉；
 * 签完用 `signing.json` 里软件认的公钥自查。这一步只碰包的字节，不跑插件代码，见 `signing.ts`。
 */
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { signIndex } from '@openatelier/host-core/release-signing';
import { indexPublicKey, runStep, takeEnvironment } from '../release/pipeline-environment.ts';
import { SIGNING_SECRETS } from '../release/signing-keys.ts';
import { PackagingError } from './self-check.ts';
import { signPluginPackage } from './signing.ts';

const USAGE = '用法：pnpm sign:plugin <包>';

await runStep('签插件包', async () => {
  const privateKey = takeEnvironment(SIGNING_SECRETS.indexKey);
  const { positionals } = parseArgs({ allowPositionals: true, options: {} });
  const [file] = positionals;
  if (file === undefined || positionals.length !== 1) {
    throw new Error(USAGE);
  }
  try {
    await signPluginPackage({
      file: resolve(file),
      sign: (bytes) => signIndex(bytes, privateKey),
      publicKey: indexPublicKey(),
    });
  } catch (error) {
    if (error instanceof PackagingError) {
      throw new Error(`\n${error.problems.map((problem) => `- ${problem}`).join('\n')}`, {
        cause: error,
      });
    }
    throw error;
  }
  console.log(JSON.stringify({ file: resolve(file), signed: true }));
});
