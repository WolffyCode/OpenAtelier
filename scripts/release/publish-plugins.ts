/**
 * `pnpm release:publish-plugins --plan <plan.json> --dir <目录>`：发布流水线的 publish-plugins（需求 0247）。`<目录>` 下每个
 * 要构建的插件一个 `signed-plugin-<id>` 子目录，是它的签名 job 交出来的结果和签好的包。每个包用软件认的公钥再核一遍，建预发布
 * release；写步骤输出 `published`（这次发没发插件），总清单那一步看它。不拿任何机密，只用工作流自带的令牌。
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { readablePackagingError } from '../plugins/self-check.ts';
import { ghReleaseStore } from './github-releases.ts';
import {
  indexPublicKey,
  releaseRepository,
  runStep,
  writeStepOutputs,
} from './pipeline-environment.ts';
import { pluginArtifactNameOf, publishPlannedPlugins } from './plugin-release.ts';
import { readPassedReleasePlan } from './release-plan.ts';

await runStep('发布插件', async () => {
  const { values } = parseArgs({ options: { plan: { type: 'string' }, dir: { type: 'string' } } });
  if (values.plan === undefined || values.dir === undefined) {
    throw new Error('要用 --plan、--dir 指定 plan.json 和签名 job 的产物在哪');
  }
  const plan = readPassedReleasePlan(values.plan);
  if (!plan.isPublishing) {
    throw new Error('发布开关关着：不该发布插件');
  }
  const directory = resolve(values.dir);
  try {
    const published = await publishPlannedPlugins({
      store: ghReleaseStore(releaseRepository()),
      plan,
      directoryOf: (id) => join(directory, pluginArtifactNameOf(id)),
      publicKey: indexPublicKey(),
      workDirectory: mkdtempSync(join(tmpdir(), 'openatelier-publish-plugins-')),
    });
    writeStepOutputs({ published: String(published.length > 0) });
    console.log(published.length === 0 ? '这次没有插件要发' : `发布了 ${published.join('、')}`);
  } catch (error) {
    throw readablePackagingError(error);
  }
});
