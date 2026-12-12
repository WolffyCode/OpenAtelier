/**
 * `pnpm release:seeds --plan <plan.json> --signed <目录> --out <目录>`：发布流水线的 `seeds` 作业（需求 0268）。`--signed` 下每个
 * 这次签了的插件一个 `signed-plugin-<id>` 子目录（签名 job 的产物）。按 plan 的 `seeds` 定安装包带哪几个插件包、哪一版，写进
 * `--out`，种子清单用清单私钥签。私钥只从环境变量 `OA_INDEX_SIGNING_KEY` 来，一开头读出来就从环境变量里删掉。不跑插件代码。
 */
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { readablePackagingError } from '../plugins/self-check.ts';
import { ghReleaseStore } from './github-releases.ts';
import {
  indexPublicKey,
  PIPELINE_ENV,
  releaseRepository,
  REPOSITORY_ROOT,
  requireEnvironment,
  runStep,
  takeEnvironment,
} from './pipeline-environment.ts';
import { pluginArtifactNameOf } from './plugin-release.ts';
import { readWithdrawals } from './release-index.ts';
import { readPassedReleasePlan } from './release-plan.ts';
import { writeReleaseSeeds } from './release-seeds.ts';
import { SIGNING_SECRETS } from './signing-keys.ts';

/** 签名 job 这两种结果算「这次要签的都签成了」：成了，或者没插件要发、整个跳过。 */
const SIGNED_OR_NOT_RUN: ReadonlySet<string> = new Set(['success', 'skipped']);

await runStep('定安装包带的插件', async () => {
  const privateKeyPem = takeEnvironment(SIGNING_SECRETS.indexKey);
  const { values } = parseArgs({
    options: { plan: { type: 'string' }, signed: { type: 'string' }, out: { type: 'string' } },
  });
  if (values.plan === undefined || values.signed === undefined || values.out === undefined) {
    throw new Error('要用 --plan、--signed、--out 指定 plan.json、签名 job 的产物在哪、种子写到哪');
  }
  const plan = readPassedReleasePlan(values.plan);
  const signed = resolve(values.signed);
  const store = ghReleaseStore(releaseRepository());
  try {
    const seeds = await writeReleaseSeeds({
      plan,
      signedDirectoryOf: (id) => join(signed, pluginArtifactNameOf(id)),
      store,
      releases: await store.list(),
      withdrawals: readWithdrawals(REPOSITORY_ROOT),
      publicKey: indexPublicKey(),
      privateKeyPem,
      isEveryPluginSigned: SIGNED_OR_NOT_RUN.has(requireEnvironment(PIPELINE_ENV.signPluginResult)),
      out: resolve(values.out),
    });
    const ids = seeds.plugins.map(({ id, version }) => `${id} ${version}`);
    console.log(
      `安装包带 ${String(ids.length)} 个插件包${ids.length > 0 ? `：${ids.join('、')}` : ''}`,
    );
  } catch (error) {
    throw readablePackagingError(error);
  }
});
