/**
 * dry-run 时这次构建出来、还没发布的（需求 0228、0249）：软件那一版和要发的插件，重算总清单时当作已发布的一起算，看发出去
 * 会是什么样。
 */
import { join, resolve } from 'node:path';
import type { AppEntry } from '@openatelier/protocol';
import { appEntryOf } from './app-release.ts';
import { readPackageResult } from './package-result.ts';
import { PIPELINE_ENV, verifyPassedFile } from './pipeline-environment.ts';
import { type PluginCandidate, pendingPluginOf } from './plugin-entries.ts';
import { checkPlannedPlugins, pluginArtifactNameOf } from './plugin-release.ts';
import { readPassedReleasePlan, type ReleasePlan } from './release-plan.ts';

/** 软件那一版（这次不发软件是 undefined）和要发的插件。 */
export interface PendingRelease {
  readonly app: AppEntry | undefined;
  readonly plugins: readonly PluginCandidate[];
}

/** 不是 dry-run：没有待发布的。 */
export const NOTHING_PENDING: PendingRelease = { app: undefined, plugins: [] };

/** dry-run 时给上的几样，都是前面的 job 交来的。 */
export interface PendingFiles {
  readonly plan: string | undefined;
  readonly appResult: string | undefined;
  /** 每个签名 job 的产物下到各自以产物名命名的子目录里。 */
  readonly signedPlugins: string | undefined;
}

/**
 * dry-run 时这次要发的插件：照 publish-plugins 那样全部核过（{@link checkPlannedPlugins}）。核不过的话真发布时 publish-plugins
 * 会整个失败、一个都不发，所以这里也一个都不算，只打日志：插件挂了不挡总清单。
 */
async function pendingPluginsOf(input: {
  readonly plan: ReleasePlan;
  readonly signedPlugins: string;
  readonly publicKey: string;
  readonly now: Date;
}): Promise<PluginCandidate[]> {
  try {
    const checked = await checkPlannedPlugins({
      plan: input.plan,
      directoryOf: (id) => join(input.signedPlugins, pluginArtifactNameOf(id)),
      publicKey: input.publicKey,
    });
    return checked.map((item) => pendingPluginOf(item.checked, input.now.toISOString()));
  } catch (error) {
    console.log(
      `待发布的插件核不过，真发布时一个都发不出去，这次都不算：${error instanceof Error ? error.message : String(error)}`,
    );
    return [];
  }
}

/**
 * dry-run 时这次还没发布的：软件那一版和要发的插件，当作已发布的一起算。打包结果先按 job 输出的 sha256 核过。不是
 * dry-run（什么都没给）是 {@link NOTHING_PENDING}。
 * @throws 给了打包结果或插件却没给 plan、plan 说发软件却没给打包结果（或者反过来）、sha256 对不上、发布开关开着时
 */
export async function readPendingRelease(input: {
  readonly files: PendingFiles;
  /** 核插件包签名用的公钥：软件认的那一把。 */
  readonly publicKey: string;
  readonly now: Date;
}): Promise<PendingRelease> {
  const { files, now } = input;
  if (files.plan === undefined) {
    if (files.appResult !== undefined || files.signedPlugins !== undefined) {
      throw new Error('--pending-result、--pending-plugins 要跟 --pending-plan 一起给');
    }
    return NOTHING_PENDING;
  }
  const plan = readPassedReleasePlan(files.plan);
  if (plan.isPublishing) {
    throw new Error('发布开关开着时这一版已经发布了，不该再给待发布的');
  }
  const isAppPending = plan.app.decision === 'publish';
  if (isAppPending !== (files.appResult !== undefined)) {
    throw new Error('plan 要发软件时（也只有这时）要给 --pending-result');
  }
  let app: AppEntry | undefined;
  if (files.appResult !== undefined) {
    const resultFile = resolve(files.appResult);
    verifyPassedFile(resultFile, PIPELINE_ENV.appResultSha256);
    app = appEntryOf({
      plan,
      result: readPackageResult(resultFile),
      publishedAt: now.toISOString(),
    });
  }
  const plugins =
    files.signedPlugins === undefined
      ? []
      : await pendingPluginsOf({
          plan,
          signedPlugins: resolve(files.signedPlugins),
          publicKey: input.publicKey,
          now,
        });
  return { app, plugins };
}
