/**
 * `pnpm release:withdraw --tag <tag> --reason <一句话>`、`pnpm release:withdraw --tag <tag> --undo`：撤回工作流
 * `withdraw.yml` 的第一步（需求 0228）。只在 beta 上、发布开关开着时跑；打或删记号、改标题，总清单由后面那一步重算。
 */
import { parseArgs } from 'node:util';
import { ghReleaseStore } from './github-releases.ts';
import {
  isPublishingEnabled,
  PIPELINE_ENV,
  releaseRepository,
  REPOSITORY_ROOT,
  requireEnvironment,
  runStep,
} from './pipeline-environment.ts';
import { PUBLISHED_CHANNEL } from './release-tags.ts';
import { undoWithdrawal, withdrawRelease } from './withdrawal.ts';

await runStep('撤回', async () => {
  const { values } = parseArgs({
    options: {
      tag: { type: 'string' },
      reason: { type: 'string' },
      undo: { type: 'boolean', default: false },
    },
  });
  const { tag, reason, undo: isUndo } = values;
  if (tag === undefined) {
    throw new Error('要用 --tag 指定撤回哪一版（比如 app-v0.3.1-beta）');
  }
  const branch = requireEnvironment(PIPELINE_ENV.branch);
  if (branch !== PUBLISHED_CHANNEL) {
    throw new Error(`撤回只在 ${PUBLISHED_CHANNEL} 上跑，现在在 ${branch}`);
  }
  if (!isPublishingEnabled()) {
    throw new Error('发布开关关着：还没有发出去的版本可撤');
  }
  const store = ghReleaseStore(releaseRepository());
  if (isUndo) {
    await undoWithdrawal({ store, repository: REPOSITORY_ROOT, tag });
    console.log(`撤回的撤回：${tag} 的记号删了`);
    return;
  }
  await withdrawRelease({
    store,
    repository: REPOSITORY_ROOT,
    tag,
    reason: reason ?? '',
    now: new Date(),
  });
  console.log(`撤回了 ${tag}`);
});
