/**
 * `pnpm release:build-index --dir <目录> [--pending-plan <plan.json> --pending-result <打包结果>]`：重算总清单（需求 0184、
 * 0228）。按 GitHub 上全部已发布的 release 和撤回记号重算一份，写成 `<目录>/index.json`，还没签名。发布流水线和撤回
 * 都用它。dry-run 时给上这次的 plan 和打包结果，把还没发布的这一版当作已发布的一起算，看发出去会是什么样。
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { appEntryOf } from './app-release.ts';
import { ghReleaseStore } from './github-releases.ts';
import { composeCurrentIndex } from './index-release.ts';
import { jsonFileBytes } from './json-file.ts';
import { readPackageResult } from './package-result.ts';
import { releaseRepository, REPOSITORY_ROOT, runStep } from './pipeline-environment.ts';
import { readReleasePlan } from './release-plan.ts';
import { INDEX_FILE } from './release-tags.ts';

await runStep('重算总清单', async () => {
  const { values } = parseArgs({
    options: {
      dir: { type: 'string' },
      'pending-plan': { type: 'string' },
      'pending-result': { type: 'string' },
    },
  });
  if (values.dir === undefined) {
    throw new Error('要用 --dir 指定总清单写到哪个目录');
  }
  const pendingPlan = values['pending-plan'];
  const pendingResult = values['pending-result'];
  if ((pendingPlan === undefined) !== (pendingResult === undefined)) {
    throw new Error('--pending-plan 和 --pending-result 要一起给');
  }
  const plan = pendingPlan === undefined ? undefined : readReleasePlan(resolve(pendingPlan));
  if (plan?.isPublishing === true) {
    throw new Error('发布开关开着时这一版已经发布了，不该再给待发布的那一版');
  }
  const now = new Date();
  const githubRepository = releaseRepository();
  const index = await composeCurrentIndex({
    store: ghReleaseStore(githubRepository),
    repository: REPOSITORY_ROOT,
    githubRepository,
    pending:
      plan === undefined || pendingResult === undefined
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
  writeFileSync(join(directory, INDEX_FILE), jsonFileBytes(index));
  console.log(`第 ${String(index.sequence)} 份总清单：beta ${index.app.beta?.version ?? '没有'}`);
});
