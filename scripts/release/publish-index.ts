/**
 * `pnpm release:publish-index --plan <plan.json> --dir <目录>`：发布流水线 index 的最后一步（需求 0184）。把签好的
 * 总清单发成正式的 latest release，发完自检、清理旧的。只在发布开关开着时跑；不拿清单私钥。
 */
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { ghReleaseStore } from './github-releases.ts';
import { GITHUB_WEB_BASE, publishIndex } from './index-release.ts';
import {
  PIPELINE_ENV,
  REPOSITORY_ROOT,
  requireEnvironment,
  runStep,
} from './pipeline-environment.ts';
import { readReleasePlan } from './release-plan.ts';

await runStep('发布总清单', async () => {
  const { values } = parseArgs({
    options: { plan: { type: 'string' }, dir: { type: 'string' } },
  });
  if (values.plan === undefined || values.dir === undefined) {
    throw new Error('要用 --plan、--dir 指定 plan.json 和签好的总清单所在的目录');
  }
  if (!readReleasePlan(resolve(values.plan)).isPublishing) {
    throw new Error('发布开关关着：不该发布总清单');
  }
  const betaHead = execFileSync('git', ['-C', REPOSITORY_ROOT, 'rev-parse', 'HEAD'], {
    encoding: 'utf8',
  }).trim();
  await publishIndex({
    store: ghReleaseStore(requireEnvironment(PIPELINE_ENV.repository)),
    directory: resolve(values.dir),
    targetCommit: betaHead,
    webBase: GITHUB_WEB_BASE,
  });
  console.log('总清单发好了，latest 已经跳到它');
});
