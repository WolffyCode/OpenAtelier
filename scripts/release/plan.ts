/**
 * `pnpm release:plan --out <plan.json>`：发布流水线的第一步（需求 0184）。在 beta 的检出上算这次要做什么，写成
 * `plan.json`，再把 `decision`、`is-publishing` 写成步骤输出给后面 job 的 `if:` 用。只读，不动任何 release。
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { ghReleaseStore } from './github-releases.ts';
import {
  isPublishingEnabled,
  PIPELINE_ENV,
  REPOSITORY_ROOT,
  requireEnvironment,
  runStep,
  trustedIndexKeys,
  writeStepOutputs,
} from './pipeline-environment.ts';
import { planRelease } from './release-plan.ts';

const JSON_INDENT = 2;

await runStep('plan ', async () => {
  const { values } = parseArgs({ options: { out: { type: 'string' } } });
  if (values.out === undefined) {
    throw new Error('要用 --out 指定 plan.json 写到哪');
  }
  const githubRepository = requireEnvironment(PIPELINE_ENV.repository);
  const plan = await planRelease({
    repository: REPOSITORY_ROOT,
    store: ghReleaseStore(githubRepository),
    trustedKeys: trustedIndexKeys(),
    githubRepository,
    isPublishing: isPublishingEnabled(),
  });
  const out = resolve(values.out);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(plan, null, JSON_INDENT)}\n`);
  writeStepOutputs({ decision: plan.decision, 'is-publishing': String(plan.isPublishing) });
  console.log(
    `${plan.version}（${plan.tag}，alpha ${plan.alphaCommit}）：${plan.decision}；` +
      `${plan.isPublishing ? '发布开关开着' : '不发布（开关关着或 dry-run）'}；变更 ${String(plan.changes.length)} 条`,
  );
});
