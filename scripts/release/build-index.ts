/**
 * `pnpm release:build-index --dir <目录> [--pending-plan <plan.json> --pending-result <打包结果>]`：重算总清单（需求 0184、
 * 0228）。按 GitHub 上全部已发布的 release 和撤回记号重算一份，写成 `<目录>/index.json`，还没签名。发布流水线和撤回
 * 都用它。dry-run 时给上这次的 plan 和打包结果，把还没发布的这一版当作已发布的一起算，看发出去会是什么样。
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { AppEntry } from '@openatelier/protocol';
import { appEntryOf } from './app-release.ts';
import { ghReleaseStore } from './github-releases.ts';
import { composeCurrentIndex } from './index-release.ts';
import { jsonFileBytes } from './json-file.ts';
import { readPackageResult } from './package-result.ts';
import {
  PIPELINE_ENV,
  releaseRepository,
  REPOSITORY_ROOT,
  runStep,
  verifyPassedFile,
} from './pipeline-environment.ts';
import { readPassedReleasePlan } from './release-plan.ts';
import { INDEX_FILE } from './release-tags.ts';

/**
 * dry-run 时这次还没发布的那一版软件：两个文件都是前面的 job 交来的，先按 job 输出的 sha256 核过；没给就是 undefined。
 * @throws 只给了一个、sha256 对不上、发布开关开着时
 */
function pendingAppOf(
  pendingPlan: string | undefined,
  pendingResult: string | undefined,
  now: Date,
): AppEntry | undefined {
  if (pendingPlan === undefined && pendingResult === undefined) {
    return undefined;
  }
  if (pendingPlan === undefined || pendingResult === undefined) {
    throw new Error('--pending-plan 和 --pending-result 要一起给');
  }
  const resultFile = resolve(pendingResult);
  verifyPassedFile(resultFile, PIPELINE_ENV.appResultSha256);
  const plan = readPassedReleasePlan(pendingPlan);
  if (plan.isPublishing) {
    throw new Error('发布开关开着时这一版已经发布了，不该再给待发布的那一版');
  }
  return appEntryOf({
    plan,
    result: readPackageResult(resultFile),
    publishedAt: now.toISOString(),
  });
}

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
  const now = new Date();
  const pending = pendingAppOf(values['pending-plan'], values['pending-result'], now);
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
  console.log(`第 ${String(index.sequence)} 份总清单：beta ${index.app.beta?.version ?? '没有'}`);
});
