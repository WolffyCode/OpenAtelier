import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  OFFICIAL_PLUGIN_ID_PREFIX,
  productManifestSchema,
  type PluginKind,
  type ProductManifest,
} from '@openatelier/protocol';
import { MANIFEST_FILE } from './package/plugin-package.ts';
import type { PluginCandidate } from './plugin-candidates.ts';

/**
 * 开发入口交来的仓库插件（设计第 12 节）：启动时构建好的那一代，和之后每重新构建好一代就报一次的订阅。主机内核只认
 * 「有没有人交给我这个来源」，自己不构建、不读环境变量；正式包、测试包的入口不交，所以没有这条路。
 */
export interface RepoPluginSource {
  readonly candidates: readonly PluginCandidate[];
  /** 启动时没构建成的：哪个目录、为什么（host 记进日志）。 */
  readonly failures: readonly RepoBuildFailure[];
  /** 之后某个仓库插件重新构建好一代调 `onBuilt`，构建失败调 `onFailed`；返回停掉的函数。 */
  watch(
    onBuilt: (candidate: PluginCandidate) => void,
    onFailed: (failure: RepoBuildFailure) => void,
  ): () => void;
}

/** 一次没构建成。 */
export interface RepoBuildFailure {
  readonly directory: string;
  readonly message: string;
}

// 仓库插件免签名，种类照它清单里写的算：这样才能在开发版里开发官方插件、系统插件
function repoKindOf(manifest: ProductManifest): PluginKind {
  if (manifest.kind === 'system') {
    return 'system';
  }
  return manifest.id.startsWith(OFFICIAL_PLUGIN_ID_PREFIX) ? 'official' : 'personal';
}

/**
 * 读构建好的一代仓库插件（版本目录里的产物清单），变成要登记的候选，来源记 `repo`。
 * @throws 产物清单读不了、不合格式时
 */
export async function readRepoCandidate(
  directory: string,
  generation: number,
): Promise<PluginCandidate> {
  const raw: unknown = JSON.parse(await readFile(join(directory, MANIFEST_FILE), 'utf8'));
  const manifest = productManifestSchema.parse(raw);
  return {
    id: manifest.id,
    kind: repoKindOf(manifest),
    origin: 'repo',
    generation,
    directory,
    manifest,
  };
}
