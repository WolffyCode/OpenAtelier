/**
 * `pnpm package:plugin <目录名或 id> [--previous <指纹>] [--sign] [--out <目录>]`（需求 0241，设计第 10.7 节）：打一个插件包。
 * 指纹跟 `--previous` 一样时只打一行 `{ id, fingerprint, publish: false }`；不一样才算版本号、打包，打一行
 * `{ id, fingerprint, publish: true, version, file, manifestFile }`。`--sign` 用 `OA_INDEX_SIGNING_KEY`（只在 GitHub 的
 * `publish` 环境里有）签 `plugin.json`，签完用 `signing.json` 里软件认的公钥自查。
 */
import { relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { signIndex } from '@openatelier/host-core/release-signing';
import {
  indexPublicKey,
  REPOSITORY_ROOT,
  requireEnvironment,
  runStep,
} from '../release/pipeline-environment.ts';
import { SIGNING_SECRETS } from '../release/signing-keys.ts';
import { findPluginDirectory } from './plugin-directory.ts';
import { packagePlugin, PackagingError } from './packaging.ts';
import { pluginReleaseOf } from './plugin-units.ts';

/** 不给 `--out` 时包放这里（`out/` 不入库）。 */
const DEFAULT_OUT = 'out/plugins';

await runStep('打插件包', async () => {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      previous: { type: 'string' },
      sign: { type: 'boolean', default: false },
      out: { type: 'string' },
    },
  });
  const [nameOrId] = positionals;
  if (nameOrId === undefined || positionals.length !== 1) {
    throw new Error(
      '用法：pnpm package:plugin <目录名或 id> [--previous <指纹>] [--sign] [--out <目录>]',
    );
  }
  const directory = findPluginDirectory(REPOSITORY_ROOT, nameOrId);
  const root = relative(REPOSITORY_ROOT, directory).split(sep).join('/');
  const signing = values.sign
    ? {
        sign: (bytes: Buffer) => signIndex(bytes, requireEnvironment(SIGNING_SECRETS.indexKey)),
        publicKey: indexPublicKey(),
      }
    : undefined;
  try {
    const result = await packagePlugin({
      directory,
      outDirectory: resolve(values.out ?? resolve(REPOSITORY_ROOT, DEFAULT_OUT)),
      ...(values.previous === undefined ? {} : { previousFingerprint: values.previous }),
      releaseOf: (id) => pluginReleaseOf(REPOSITORY_ROOT, { root, id }),
      ...(signing === undefined ? {} : { signing }),
    });
    console.log(JSON.stringify(result));
  } catch (error) {
    if (error instanceof PackagingError) {
      throw new Error(`\n${error.problems.map((problem) => `- ${problem}`).join('\n')}`, {
        cause: error,
      });
    }
    throw error;
  }
});
