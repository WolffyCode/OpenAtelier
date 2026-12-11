/**
 * 发插件的构建那一步（需求 0247，方案第 5 节第 3 处）：一个插件一个构建 job，跑 `package:plugin` 的同一个函数，跟 plan 给的
 * 上一次发布的指纹比。这是流水线里唯一跑插件代码的一步，所以拿不到任何机密、不碰别的插件：插件代码起的孙进程能活过记录
 * 那一步，同一个 job 里打几个插件，它就能在上传前改掉别的插件的包（K2 审核查出来的）。
 */
import { rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { packagePlugin } from '../plugins/packaging.ts';
import { pluginReleaseOf } from '../plugins/plugin-units.ts';
import { jsonFileBytes } from './json-file.ts';
import {
  PLUGIN_BUILD_RESULT_FILE,
  type PluginBuildResult,
  pluginToBuild,
} from './plugin-release.ts';
import type { ReleasePlan } from './release-plan.ts';

/**
 * 构建 plan 让构建的插件 `id`，结果和（要发时）没签名的包写进 `outDirectory`。指纹跟上一次的一样就是「不用发」，不出包。
 * @throws plan 里它不用构建、打包没过、指纹变了算出来的版本号却跟 plan 的不一样时
 */
export async function buildPluginRelease(input: {
  /** 本地检出（要有完整历史和 tag）。 */
  readonly repository: string;
  readonly plan: ReleasePlan;
  readonly id: string;
  readonly outDirectory: string;
}): Promise<PluginBuildResult> {
  const { repository, id } = input;
  const plugin = pluginToBuild(input.plan, id);
  const packaged = await packagePlugin({
    directory: join(repository, ...plugin.directory.split('/')),
    outDirectory: input.outDirectory,
    ...(plugin.previousFingerprint === null
      ? {}
      : { previousFingerprint: plugin.previousFingerprint }),
    releaseOf: (builtId) => pluginReleaseOf(repository, { root: plugin.directory, id: builtId }),
  });
  if (packaged.id !== id) {
    throw new Error(`${plugin.directory} 打出来的是 ${packaged.id}，不是 plan 里的 ${id}`);
  }
  let result: PluginBuildResult = packaged;
  if (packaged.publish) {
    // 发布时产物清单从签好的包里取，旁边这一份不留，免得两份
    rmSync(packaged.manifestFile);
    if (packaged.version !== plugin.version) {
      throw new Error(
        `${id} 的指纹变了，打包算出来的版本 ${packaged.version} 跟 plan 的 ${plugin.version} 不一样`,
      );
    }
    const { fingerprint, version, file } = packaged;
    result = { id, fingerprint, publish: true, version, file: basename(file) };
  }
  writeFileSync(join(input.outDirectory, PLUGIN_BUILD_RESULT_FILE), jsonFileBytes(result));
  return result;
}
