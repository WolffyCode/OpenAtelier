/**
 * `pnpm release:check-plugin-build --plan <plan.json> --plugin <id> --dir <构建产物>`：签名 job 签之前的那一步（需求 0247）。
 * 只读包的字节，核构建 job 交出来的就是 plan 让这个插件发的那个包，把要签的包写成步骤输出 `file`（「不用发」时是空的），
 * 签名那一步只签它。这一步不拿私钥。
 */
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { readablePackagingError } from '../plugins/self-check.ts';
import { runStep, writeStepOutputs } from './pipeline-environment.ts';
import { checkPluginBuild } from './plugin-release.ts';
import { readPassedReleasePlan } from './release-plan.ts';

await runStep('核插件包', async () => {
  const { values } = parseArgs({
    options: { plan: { type: 'string' }, plugin: { type: 'string' }, dir: { type: 'string' } },
  });
  if (values.plan === undefined || values.plugin === undefined || values.dir === undefined) {
    throw new Error('要用 --plan、--plugin、--dir 指定 plan.json、哪个插件、构建产物在哪');
  }
  try {
    const checked = await checkPluginBuild({
      plan: readPassedReleasePlan(values.plan),
      id: values.plugin,
      directory: resolve(values.dir),
      publicKey: null,
    });
    writeStepOutputs({ file: checked?.file ?? '' });
    console.log(checked === undefined ? `${values.plugin}：不用发` : `要签：${checked.file}`);
  } catch (error) {
    throw readablePackagingError(error);
  }
});
