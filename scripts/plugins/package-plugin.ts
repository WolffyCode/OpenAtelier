/**
 * `pnpm package:plugin <目录名或 id> [--previous <指纹>] [--out <目录>]`（需求 0241，设计第 10.7 节）：打一个插件包。
 * 指纹跟 `--previous` 一样时只打一行 `{ id, fingerprint, publish: false }`；不一样才算版本号、打包，打一行
 * `{ id, fingerprint, publish: true, version, file, manifestFile }`。出的包不带签名，签名另用 `pnpm sign:plugin`。
 */
import { relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { REPOSITORY_ROOT, runStep } from '../release/pipeline-environment.ts';
import { findPluginDirectory } from './plugin-directory.ts';
import { packagePlugin } from './packaging.ts';
import { PackagingError } from './self-check.ts';
import { pluginReleaseOf } from './plugin-units.ts';

/** 不给 `--out` 时包放这里（`out/` 不入库）。 */
const DEFAULT_OUT = 'out/plugins';

await runStep('打插件包', async () => {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      previous: { type: 'string' },
      out: { type: 'string' },
    },
  });
  const [nameOrId] = positionals;
  if (nameOrId === undefined || positionals.length !== 1) {
    throw new Error('用法：pnpm package:plugin <目录名或 id> [--previous <指纹>] [--out <目录>]');
  }
  const directory = findPluginDirectory(REPOSITORY_ROOT, nameOrId);
  const root = relative(REPOSITORY_ROOT, directory).split(sep).join('/');
  try {
    const result = await packagePlugin({
      directory,
      outDirectory: resolve(values.out ?? resolve(REPOSITORY_ROOT, DEFAULT_OUT)),
      ...(values.previous === undefined ? {} : { previousFingerprint: values.previous }),
      releaseOf: (id) => pluginReleaseOf(REPOSITORY_ROOT, { root, id }),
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
