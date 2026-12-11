/**
 * 测试专用（需求 0243）：照 `pnpm package:plugin` 打一个插件目录，版本号由调用方定、不从 Git 历史算，可选用测试钥匙签。
 * testkit 的 `plugin-fixtures.ts` 起子进程调它（testkit 不能 import 脚本），打出来的包只放进假 GitHub 或本地导入，不进仓库。
 * 用法：`node scripts/plugins/testing/pack-fixture.ts <插件目录> --version <完整版本号> --out <目录> [--sign-key-file <PEM>]`，
 * 打出一行 `{ id, version, file, manifestFile, isSigned }`。
 */
import { createPrivateKey } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { rawPublicKeyOf, signIndex } from '@openatelier/host-core/release-signing';
import { runStep } from '../../release/pipeline-environment.ts';
import { packagePlugin } from '../packaging.ts';
import { readablePackagingError } from '../self-check.ts';
import { signPluginPackage } from '../signing.ts';

const USAGE =
  '用法：node scripts/plugins/testing/pack-fixture.ts <插件目录> --version <完整版本号> --out <目录> [--sign-key-file <PEM>]';
/** 测试包不对应哪个提交。 */
const FIXTURE_COMMIT = 'fixture';

await runStep('打测试插件包', async () => {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      version: { type: 'string' },
      out: { type: 'string' },
      'sign-key-file': { type: 'string' },
    },
  });
  const [directory] = positionals;
  const { version, out } = values;
  if (
    directory === undefined ||
    positionals.length !== 1 ||
    version === undefined ||
    out === undefined
  ) {
    throw new Error(USAGE);
  }
  try {
    const result = await packagePlugin({
      directory: resolve(directory),
      outDirectory: resolve(out),
      releaseOf: () => ({
        version,
        build: { commit: FIXTURE_COMMIT, committedAt: new Date().toISOString() },
        changes: [],
      }),
    });
    if (!result.publish) {
      throw new Error(`${result.id} 没打出包`);
    }
    const keyFile = values['sign-key-file'];
    if (keyFile !== undefined) {
      const privateKeyPem = readFileSync(keyFile, 'utf8');
      await signPluginPackage({
        file: result.file,
        sign: (bytes) => signIndex(bytes, privateKeyPem),
        publicKey: rawPublicKeyOf(createPrivateKey(privateKeyPem)),
      });
    }
    const { id, file, manifestFile } = result;
    console.log(
      JSON.stringify({ id, version, file, manifestFile, isSigned: keyFile !== undefined }),
    );
  } catch (error) {
    throw readablePackagingError(error);
  }
});
