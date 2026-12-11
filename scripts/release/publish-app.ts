/**
 * `pnpm release:publish-app --plan <plan.json> --result <打包结果>`：发布流水线的 publish（需求 0184）。只在发布开关
 * 开着、plan 判定要发时跑；不拿任何机密，只用工作流自带的令牌。
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { publishApp } from './app-release.ts';
import { ghReleaseStore } from './github-releases.ts';
import { readPackageResult, zipBesideResult } from './package-result.ts';
import {
  PIPELINE_ENV,
  releaseRepository,
  runStep,
  verifyPassedFile,
} from './pipeline-environment.ts';
import { readPassedReleasePlan } from './release-plan.ts';

await runStep('发布软件', async () => {
  const { values } = parseArgs({
    options: { plan: { type: 'string' }, result: { type: 'string' } },
  });
  if (values.plan === undefined || values.result === undefined) {
    throw new Error('要用 --plan、--result 指定 plan.json 和打包结果');
  }
  const plan = readPassedReleasePlan(values.plan);
  if (!plan.isPublishing || plan.app.decision !== 'publish') {
    throw new Error(
      `plan 里软件是 ${plan.app.decision}、发布开关${plan.isPublishing ? '开着' : '关着'}：不该发布软件`,
    );
  }
  const resultFile = resolve(values.result);
  verifyPassedFile(resultFile, PIPELINE_ENV.appResultSha256);
  const result = readPackageResult(resultFile);
  const entry = await publishApp({
    store: ghReleaseStore(releaseRepository()),
    plan,
    result,
    zipFile: zipBesideResult(resultFile, result),
    workDirectory: mkdtempSync(join(tmpdir(), 'openatelier-publish-app-')),
    now: new Date(),
  });
  console.log(`发布了 ${entry.tag}`);
});
