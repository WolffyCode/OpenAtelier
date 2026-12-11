/**
 * `node scripts/plugins/build-repo-plugin.ts <插件目录> --out <版本目录>`（需求 0242，设计第 12 节）：开发 host 把仓库里一个
 * 第 2 版的插件构建成「仓库插件」的一代。跟 `package:plugin` 同一条构建（`buildProduct`），只是不签名、不比指纹、不打 zip：
 * 文件和产物清单直接写进版本目录，打一行 `{ id, manifestFile }`。只给开发入口（`apps/host/src/repo-plugins.ts`）起子进程用。
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { MANIFEST_FILE } from '@openatelier/host-core/plugin-package';
import type { ProductManifest } from '@openatelier/protocol';
import { runStep } from '../release/pipeline-environment.ts';
import { buildProduct, manifestBytesOf } from './packaging.ts';
import { readablePackagingError } from './self-check.ts';

/** 仓库插件不发布，没有算出来的版本号：插件列表、页面地址里都显示这个。 */
const REPO_VERSION = '0.0.0-repo';
const REPO_COMMIT = 'repo';

await runStep('构建仓库插件', async () => {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { out: { type: 'string' } },
  });
  const [directory] = positionals;
  if (directory === undefined || positionals.length !== 1 || values.out === undefined) {
    throw new Error('用法：node scripts/plugins/build-repo-plugin.ts <插件目录> --out <版本目录>');
  }
  const outDirectory = resolve(values.out);
  const workDirectory = mkdtempSync(join(tmpdir(), 'openatelier-repo-plugin-'));
  try {
    const { id, core, files, fileHashes, fingerprint } = await buildProduct(
      resolve(directory),
      workDirectory,
    );
    const manifest: ProductManifest = {
      ...core,
      files: fileHashes,
      fingerprint,
      version: REPO_VERSION,
      build: { commit: REPO_COMMIT, committedAt: new Date().toISOString() },
      changes: [],
    };
    for (const [path, bytes] of files) {
      const file = join(outDirectory, path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, bytes);
    }
    const manifestFile = join(outDirectory, MANIFEST_FILE);
    writeFileSync(manifestFile, manifestBytesOf(manifest));
    console.log(JSON.stringify({ id, manifestFile }));
  } catch (error) {
    throw readablePackagingError(error);
  } finally {
    // 构建、记录用的临时目录，不是用户的东西
    rmSync(workDirectory, { recursive: true, force: true });
  }
});
