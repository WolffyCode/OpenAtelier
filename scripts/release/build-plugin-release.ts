/**
 * `pnpm release:build-plugin --plan <plan.json> --plugin <id> --out <目录>`：发布流水线给一个插件单起的构建 job（需求 0247）。
 * 结果写成 `<目录>/result.json`，要发时旁边是没签名的包。这一步跑插件代码，job 里没有任何机密。
 */
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { readablePackagingError } from '../plugins/self-check.ts';
import { REPOSITORY_ROOT, runStep } from './pipeline-environment.ts';
import { buildPluginRelease } from './plugin-build.ts';
import { readPassedReleasePlan } from './release-plan.ts';

await runStep('构建插件', async () => {
  const { values } = parseArgs({
    options: { plan: { type: 'string' }, plugin: { type: 'string' }, out: { type: 'string' } },
  });
  if (values.plan === undefined || values.plugin === undefined || values.out === undefined) {
    throw new Error('要用 --plan、--plugin、--out 指定 plan.json、哪个插件、结果放哪');
  }
  const outDirectory = resolve(values.out);
  mkdirSync(outDirectory, { recursive: true });
  try {
    const result = await buildPluginRelease({
      repository: REPOSITORY_ROOT,
      plan: readPassedReleasePlan(values.plan),
      id: values.plugin,
      outDirectory,
    });
    console.log(result.publish ? `${result.id} ${result.version}：要发` : `${result.id}：不用发`);
  } catch (error) {
    throw readablePackagingError(error);
  }
});
