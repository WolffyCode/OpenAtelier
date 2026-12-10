/**
 * `pnpm release:sign-index --dir <目录>`：发布流水线里唯一拿清单私钥的一步（需求 0184）。私钥只从环境变量
 * `OA_INDEX_SIGNING_KEY` 来，签 `<目录>/index.json` 的原始字节，写出 `index.json.sig`；签完用 `signing.json` 里软件认的
 * 那一把公钥核一遍，核不过（比如 GitHub 里放的私钥跟仓库里的公钥对不上）就失败，不发一份装好的软件认不了的清单。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { readSignedIndex, signIndex } from '@openatelier/host-core/release-signing';
import {
  indexPublicKey,
  releaseRepository,
  requireEnvironment,
  runStep,
} from './pipeline-environment.ts';
import { INDEX_FILE, INDEX_SIGNATURE_FILE } from './release-tags.ts';
import { SIGNING_SECRETS } from './signing-keys.ts';

await runStep('签总清单', async () => {
  const { values } = parseArgs({ options: { dir: { type: 'string' } } });
  if (values.dir === undefined) {
    throw new Error('要用 --dir 指定总清单所在的目录');
  }
  const directory = resolve(values.dir);
  const indexBytes = readFileSync(join(directory, INDEX_FILE));
  const signatureBytes = signIndex(indexBytes, requireEnvironment(SIGNING_SECRETS.indexKey));
  const reading = readSignedIndex({
    indexBytes,
    signatureBytes,
    publicKey: indexPublicKey(),
    repository: releaseRepository(),
  });
  if (!reading.ok) {
    throw new Error(`签好的总清单自己核不过：${reading.problem}`);
  }
  writeFileSync(join(directory, INDEX_SIGNATURE_FILE), signatureBytes);
  console.log(`签好了第 ${String(reading.index.sequence)} 份总清单`);
});
