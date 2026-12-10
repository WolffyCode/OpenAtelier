/**
 * `pnpm release:build-index --plan <plan.json> --dir <目录> [--pending-result <打包结果>]`：发布流水线 index 的第一步
 * （需求 0184）。按 GitHub 上全部已发布的 release 重算一份总清单，写成 `<目录>/index.json`，还没签名。dry-run 时给上
 * 这次的打包结果，把还没发布的这一版当作已发布的一起算，看发出去会是什么样。
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { appEntryOf } from './app-release.ts';
import { ghReleaseStore } from './github-releases.ts';
import { composeCurrentIndex, indexBytesOf } from './index-release.ts';
import { readPackageResult } from './package-result.ts';
import {
  PIPELINE_ENV,
  REPOSITORY_ROOT,
  requireEnvironment,
  runStep,
} from './pipeline-environment.ts';
import { readReleasePlan } from './release-plan.ts';
import { INDEX_FILE } from './release-tags.ts';

await runStep('重算总清单', async () => {
  const { values } = parseArgs({
    options: {
      plan: { type: 'string' },
      dir: { type: 'string' },
      'pending-result': { type: 'string' },
    },
  });
  if (values.plan === undefined || values.dir === undefined) {
    throw new Error('要用 --plan、--dir 指定 plan.json 和总清单写到哪个目录');
  }
  const plan = readReleasePlan(resolve(values.plan));
  const pendingResult = values['pending-result'];
  if (plan.isPublishing && pendingResult !== undefined) {
    throw new Error('发布开关开着时这一版已经发布了，不该再给 --pending-result');
  }
  const now = new Date();
  const githubRepository = requireEnvironment(PIPELINE_ENV.repository);
  const index = await composeCurrentIndex({
    store: ghReleaseStore(githubRepository),
    repository: REPOSITORY_ROOT,
    githubRepository,
    pending:
      pendingResult === undefined
        ? undefined
        : appEntryOf({
            plan,
            result: readPackageResult(resolve(pendingResult)),
            publishedAt: now.toISOString(),
          }),
    now,
  });
  const directory = resolve(values.dir);
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, INDEX_FILE), indexBytesOf(index));
  console.log(`第 ${String(index.sequence)} 份总清单：beta ${index.app.beta?.version ?? '没有'}`);
});
