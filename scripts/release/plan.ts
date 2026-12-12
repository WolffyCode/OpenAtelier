/**
 * `pnpm release:plan --out <plan.json>`：发布流水线的第一步（需求 0184；插件 0247）。在 beta 的检出上算这次要做什么，写成
 * `plan.json`，再写步骤输出给后面 job 的 `if:` 和 matrix 用：`app-decision`、`is-publishing`、`index`、要构建的插件
 * `plugins`（id 的 JSON 数组）、`plan.json` 的 `plan-sha256`。只读，不动任何 release，不跑插件代码。
 */
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { ghReleaseStore } from './github-releases.ts';
import {
  indexPublicKey,
  isPublishingEnabled,
  releaseRepository,
  REPOSITORY_ROOT,
  runStep,
  writeStepOutputs,
} from './pipeline-environment.ts';
import { planRelease } from './release-plan.ts';
import { jsonFileBytes } from './json-file.ts';

await runStep('plan ', async () => {
  const { values } = parseArgs({ options: { out: { type: 'string' } } });
  if (values.out === undefined) {
    throw new Error('要用 --out 指定 plan.json 写到哪');
  }
  const githubRepository = releaseRepository();
  const plan = await planRelease({
    repository: REPOSITORY_ROOT,
    store: ghReleaseStore(githubRepository),
    indexPublicKey: indexPublicKey(),
    githubRepository,
    isPublishing: isPublishingEnabled(),
  });
  const out = resolve(values.out);
  mkdirSync(dirname(out), { recursive: true });
  const planBytes = jsonFileBytes(plan);
  writeFileSync(out, planBytes);
  const pluginsToBuild = Object.entries(plan.plugins)
    .filter(([, plugin]) => plugin.decision === 'build')
    .map(([id]) => id);
  writeStepOutputs({
    'app-decision': plan.app.decision,
    'is-publishing': String(plan.isPublishing),
    index: plan.index,
    plugins: JSON.stringify(pluginsToBuild),
    // 用 plan.json 的 job 先按它核：产物能被同一次运行里别的 job 换掉，job 输出只有这个 job 写得了
    'plan-sha256': createHash('sha256').update(planBytes).digest('hex'),
  });
  const { app } = plan;
  console.log(
    `软件 ${app.version}（${app.tag}，alpha ${plan.alphaCommit}）：${app.decision}；总清单：${plan.index}；` +
      `${plan.isPublishing ? '发布开关开着' : '不发布（开关关着或 dry-run）'}；变更 ${String(app.changes.length)} 条`,
  );
  for (const [id, plugin] of Object.entries(plan.plugins)) {
    console.log(`插件 ${id} ${plugin.version}：${plugin.decision}`);
  }
  console.log(`要进安装包的：${plan.seeds.length === 0 ? '没有' : plan.seeds.join('、')}`);
});
