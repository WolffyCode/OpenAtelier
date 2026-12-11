import type {
  PluginApiRange,
  PluginDiagnosticInfo,
  PluginId,
  PluginKind,
  PluginOrigin,
  ProductManifest,
} from '@openatelier/protocol';
import { loadProblemOf } from './package/verify-plugin.ts';
import type { PluginStore } from './store/plugin-store.ts';

/**
 * 一个要登记的插件版本（需求 0242，设计第 10.5、12 节）：插件仓里装着、启用的那一版，或者开发入口交来的仓库插件的一次
 * 构建。产物清单已经核过（插件仓的 `verifyBeforeLoad`、仓库插件自己构建出来的），插件服务只认它，不再读第 1 版清单。
 */
export interface PluginCandidate {
  readonly id: PluginId;
  readonly kind: PluginKind;
  readonly origin: PluginOrigin;
  /** 代数：同一个版本每换一次构建或重新起都换一个，页面和 host 的模块地址都带着它躲开模块缓存。 */
  readonly generation: number;
  /** 版本目录：`host.js`、`shared.js`、`page.js` 和产物清单都在它下面。 */
  readonly directory: string;
  readonly manifest: ProductManifest;
}

/** 插件仓里一个装着的插件这次没登记上：是哪个、为什么（给日志和以后的插件列表）。 */
export interface SkippedPlugin {
  readonly id: PluginId;
  readonly problem: PluginDiagnosticInfo;
}

/** 读插件仓要对照的：软件认的公钥（开发版是 null）、软件两侧的插件接口级别范围。 */
export interface StoreExpectation {
  readonly publicKey: string | null;
  readonly pluginApi: { readonly host: PluginApiRange; readonly page: PluginApiRange };
}

/** 这次启动装着的插件第一次登记用的代数；以后重新起、换版本由插件服务往上加（K5、K9）。 */
const FIRST_GENERATION = 1;

/**
 * 读插件仓里装着、启用的插件（当前那一版），加载前逐个核文件、身份和接口级别。`installed.json` 内容坏了时当什么都
 * 没装（插件仓自己的规矩），核不过的跳过、放进 `skipped`。仓库插件不在插件仓里，由开发入口另交。
 * @throws 读盘出错时（插件仓原样抛出的系统错误）；host 启动时插件仓已经读不出就不调这里，这次不登记插件仓里的插件
 *   （见 `preparePluginStore`）
 */
export async function readStoreCandidates(
  store: PluginStore,
  expectation: StoreExpectation,
): Promise<{ candidates: PluginCandidate[]; skipped: SkippedPlugin[] }> {
  const { state } = await store.read();
  const candidates: PluginCandidate[] = [];
  const skipped: SkippedPlugin[] = [];
  for (const [id, plugin] of Object.entries(state.plugins)) {
    if (!plugin.isEnabled) {
      continue;
    }
    const { version } = plugin.current;
    const verification = await store.verifyBeforeLoad(id, version, expectation.publicKey);
    if (!verification.ok) {
      skipped.push({ id, problem: verification.problem });
      continue;
    }
    const { manifest, signature } = verification;
    const problem = loadProblemOf(manifest, signature, expectation.pluginApi);
    if (problem !== undefined) {
      skipped.push({ id, problem });
      continue;
    }
    candidates.push({
      id,
      kind: plugin.kind,
      origin: plugin.origin,
      generation: FIRST_GENERATION,
      directory: store.versionDirectory(id, version),
      manifest,
    });
  }
  return { candidates, skipped };
}
