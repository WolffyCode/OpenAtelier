import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type {
  PluginApiRange,
  PluginDiagnosticInfo,
  PluginId,
  PluginKind,
  PluginOrigin,
  ProductManifest,
} from '@openatelier/protocol';
import type { Logger } from 'cordis';
import { kindOf, loadProblemOf } from './package/verify-plugin.ts';
import type { PluginDataLocators } from './store/disk-effects.ts';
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

/**
 * 插件仓里一个装着的插件，现在用的这一版加载前没核过、没登记（需求 0260）：是哪个、哪一版、为什么。插件服务在这次运行里记着，
 * 插件列表、提示、画布占位都经它取。
 */
export interface LoadProblem {
  readonly id: PluginId;
  readonly version: string;
  readonly problem: PluginDiagnosticInfo;
  /** 什么时候核的。 */
  readonly at: string;
}

// 加载前核出插件接口级别对不上：这一版跟这个软件不兼容，不是文件坏了
const INCOMPATIBLE_LOAD_CODES: readonly string[] = ['api-too-new', 'api-too-old'];

/**
 * 插件服务那张「加载前没核过」的表里，这个插件现在用的那一版的那一条（需求 0260 一审 S2）：表里记的是别的版本（换回、重装以前的）
 * 不算；没装（`currentVersion` 是 undefined）也没有。插件列表、操作都按它认「现在这一版是不是坏了」。
 */
export function currentLoadProblemOf(
  loadProblems: readonly LoadProblem[],
  id: PluginId,
  currentVersion: string | undefined,
): LoadProblem | undefined {
  return loadProblems.find((each) => each.id === id && each.version === currentVersion);
}

/**
 * 加载前没核过的原因是不是「文件坏了」（文件被改过、签名不对、身份对不上，设计第 14.6 节的 `damaged`）；接口级别对不上的算不兼容。
 */
export function isDamage(problem: PluginDiagnosticInfo): boolean {
  return !INCOMPATIBLE_LOAD_CODES.includes(problem.code);
}

/** 读插件仓要对照的：软件认的公钥（开发版是 null）、软件两侧的插件接口级别范围。 */
export interface StoreExpectation {
  readonly publicKey: string | null;
  readonly pluginApi: { readonly host: PluginApiRange; readonly page: PluginApiRange };
}

/** 这次启动装着的插件第一次登记用的代数；换版本时由插件服务往上加。 */
const FIRST_GENERATION = 1;

const GENERATION_QUERY = 'gen';

/**
 * 版本目录里一部分代码的模块地址，带代数（设计第 10.5 节）：Node 按地址缓存模块，同一个版本换一个代数就重新求值。
 */
export function moduleUrlOf(candidate: PluginCandidate, file: string): string {
  const url = pathToFileURL(join(candidate.directory, file));
  url.searchParams.set(GENERATION_QUERY, String(candidate.generation));
  return url.href;
}

/** 从插件仓读候选要的：插件仓、要对照的、种类跟记录对不上时写日志的地方。 */
interface StoreReader {
  readonly store: PluginStore;
  readonly expectation: StoreExpectation;
  readonly logger: Pick<Logger, 'warn'>;
}

/**
 * 插件仓里一个插件的一个版本：加载前核文件、身份和接口级别，过了回候选，没过回原因。启动时读、换上、系统插件起不来换回上一版
 * 时都走它。种类按这次核出来的签名重算（设计第 10.6 节「每次加载前按签名再算一遍」）：跟 `installed.json` 记的不一样时以算出的
 * 为准、写一条日志，不回写记录（盘上的文件是唯一的真相，跟需求 0260 出入 1 一样）。
 * @throws 读盘出错时（插件仓原样抛出的系统错误）
 */
export async function storeCandidateOf(
  reader: StoreReader,
  plugin: {
    readonly id: PluginId;
    readonly version: string;
    readonly generation: number;
    /** `installed.json` 里记的种类，只用来比对。 */
    readonly recordedKind: PluginKind;
    readonly origin: PluginOrigin;
  },
): Promise<
  { ok: true; candidate: PluginCandidate } | { ok: false; problem: PluginDiagnosticInfo }
> {
  const { store, expectation } = reader;
  const { id, version } = plugin;
  const verification = await store.verifyBeforeLoad(id, version, expectation.publicKey);
  if (!verification.ok) {
    return { ok: false, problem: verification.problem };
  }
  const { manifest, signature } = verification;
  const problem = loadProblemOf(manifest, signature, expectation.pluginApi);
  if (problem !== undefined) {
    return { ok: false, problem };
  }
  const kind = kindOf(manifest, signature);
  if (kind !== plugin.recordedKind) {
    reader.logger.warn(
      '插件 %s %s 按签名算是 %s，跟记录里的 %s 不一样，按 %s 加载',
      id,
      version,
      kind,
      plugin.recordedKind,
      kind,
    );
  }
  const candidate: PluginCandidate = {
    id,
    kind,
    origin: plugin.origin,
    generation: plugin.generation,
    directory: store.versionDirectory(id, version),
    manifest,
  };
  return { ok: true, candidate };
}

/**
 * 读插件仓里装着、启用的插件（当前那一版），加载前逐个核文件、身份和接口级别。`installed.json` 内容坏了时当什么都
 * 没装（插件仓自己的规矩），核不过的跳过、放进 `problems`。系统插件文件坏了、留着上一个的，经状态机换回上一个（设计第 10.2 节，
 * 需求 0260），再核换回的那一版；坏的那份没能进废纸篓（挪进 `trash-pending/`）的个数放进 `pendingTrash`。`shadowed` 里的（开发版里被同 id 的仓库插件顶替的）不读、不核、不换回：这次本来就不加载它。
 * 仓库插件不在插件仓里，由开发入口另交。
 * @throws 读盘出错时（插件仓原样抛出的系统错误）；host 启动时插件仓已经读不出就不调这里，这次不登记插件仓里的插件
 *   （见 `preparePluginStore`）
 */
export async function readStoreCandidates(
  pluginStore: StoreReader & { readonly dataLocators: PluginDataLocators },
  reading: { readonly at: string; readonly shadowed: ReadonlySet<PluginId> },
): Promise<{ candidates: PluginCandidate[]; problems: LoadProblem[]; pendingTrash: number }> {
  const { store, dataLocators } = pluginStore;
  const { at } = reading;
  const { state } = await store.read();
  const candidates: PluginCandidate[] = [];
  const problems: LoadProblem[] = [];
  let pendingTrash = 0;
  for (const [id, plugin] of Object.entries(state.plugins)) {
    if (!plugin.isEnabled || reading.shadowed.has(id)) {
      continue;
    }
    const { kind, origin } = plugin;
    const readVersion = (version: string) =>
      storeCandidateOf(pluginStore, {
        id,
        version,
        recordedKind: kind,
        origin,
        generation: FIRST_GENERATION,
      });
    let version = plugin.current.version;
    let read = await readVersion(version);
    if (!read.ok && isDamage(read.problem)) {
      const event = { type: 'damaged', id, version, problem: read.problem, at } as const;
      const change = await store.apply([event], dataLocators);
      pendingTrash += change.pendingTrash;
      const fellBackTo = change.state.plugins[id]?.current.version;
      if (fellBackTo !== undefined && fellBackTo !== version) {
        version = fellBackTo;
        read = await readVersion(version);
      }
    }
    if (read.ok) {
      candidates.push(read.candidate);
    } else {
      problems.push({ id, version, problem: read.problem, at });
    }
  }
  return { candidates, problems, pendingTrash };
}
