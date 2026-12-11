/**
 * `pnpm release:build-index --dir <目录> [--pending-plan <plan.json> [--pending-result <打包结果>] [--pending-plugins <目录>]]`：
 * 重算总清单（需求 0184、0228、0249）。按 GitHub 上全部已发布的 release 和撤回记号重算一份，写成 `<目录>/index.json`，
 * 还没签名。发布流水线和撤回都用它。dry-run 时给上这次的 plan、软件的打包结果、签名 job 交来的插件，把还没发布的当作
 * 已发布的一起算，看发出去会是什么样。
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { ghReleaseStore } from './github-releases.ts';
import { composeCurrentIndex } from './index-release.ts';
import { jsonFileBytes } from './json-file.ts';
import { readPendingRelease } from './pending-release.ts';
import {
  indexPublicKey,
  releaseRepository,
  REPOSITORY_ROOT,
  runStep,
} from './pipeline-environment.ts';
import { INDEX_FILE } from './release-tags.ts';

await runStep('重算总清单', async () => {
  const { values } = parseArgs({
    options: {
      dir: { type: 'string' },
      'pending-plan': { type: 'string' },
      'pending-result': { type: 'string' },
      'pending-plugins': { type: 'string' },
    },
  });
  if (values.dir === undefined) {
    throw new Error('要用 --dir 指定总清单写到哪个目录');
  }
  const now = new Date();
  const pending = await readPendingRelease({
    files: {
      plan: values['pending-plan'],
      appResult: values['pending-result'],
      signedPlugins: values['pending-plugins'],
    },
    publicKey: indexPublicKey(),
    now,
  });
  const githubRepository = releaseRepository();
  const index = await composeCurrentIndex({
    store: ghReleaseStore(githubRepository),
    repository: REPOSITORY_ROOT,
    githubRepository,
    pending,
    now,
  });
  const directory = resolve(values.dir);
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, INDEX_FILE), jsonFileBytes(index));
  const pluginIds = Object.keys(index.plugins);
  console.log(
    `第 ${String(index.sequence)} 份总清单：beta ${index.app.beta?.version ?? '没有'}；插件 ${pluginIds.length === 0 ? '没有' : pluginIds.join('、')}`,
  );
});
