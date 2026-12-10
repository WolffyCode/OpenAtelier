/**
 * `pnpm release:publish-index --dir <目录>`：重算总清单的最后一步（需求 0184、0228）。把签好的总清单发成正式的
 * latest release，发完自检、清理旧的。只在发布开关开着时跑（由工作流的 `if:` 管，结构单测钉住）；不拿清单私钥。
 */
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { ghReleaseStore } from './github-releases.ts';
import { RELEASE_SITE_URL } from '@openatelier/protocol';
import { publishIndex } from './index-release.ts';
import { releaseRepository, REPOSITORY_ROOT, runStep } from './pipeline-environment.ts';
import { git } from './repository-git.ts';

await runStep('发布总清单', async () => {
  const { values } = parseArgs({
    options: { dir: { type: 'string' } },
  });
  if (values.dir === undefined) {
    throw new Error('要用 --dir 指定签好的总清单所在的目录');
  }
  const betaHead = git(REPOSITORY_ROOT, ['rev-parse', 'HEAD']).trim();
  await publishIndex({
    store: ghReleaseStore(releaseRepository()),
    directory: resolve(values.dir),
    targetCommit: betaHead,
    webBase: RELEASE_SITE_URL,
  });
  console.log('总清单发好了，latest 已经跳到它');
});
