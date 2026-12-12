import {
  OFFICIAL_PLUGIN_ID_PREFIX,
  pluginFileOf,
  type PluginApiRange,
  type PluginDiagnosticInfo,
  type PluginEntry,
  type PluginId,
  type PluginKind,
  type ProductManifest,
} from '@openatelier/protocol';
import { verifyPluginFiles, type SignatureState } from '../store/verify-files.ts';
import { packageHashProblem, type Unpacked } from './unpack-plugin.ts';

/**
 * 核一个拆好的插件包（需求 0241，0238「设计」第 8 条，设计第 8.3、10.4、10.9 节），在线装、本地导入、打包命令自查都用它。
 * 五关按顺序，哪一关没过就停在哪一关：
 * ① 包的 sha256 跟条目里这台主机该取的那个文件一样（在线装、装种子才有条目）；
 * ② ③ 签名、每个文件、多余文件、符号链接：调插件仓的 `verifyPluginFiles`，不另写；
 * ④ 跟条目一致（id、版本、指纹、种类）和身份：`openatelier.` 开头没有我们的签名就拒；`kind: system` 要 id 前缀、我们的签名、
 *    总清单条目（装种子是 `seeds.json` 那一条）是 `system` 三条同时满足（本地导入没有条目，系统插件一律拒）；有我们的签名算官方，没有算个人；
 * ⑤ 用到的那一侧接口级别在软件公布的范围里。
 * 依赖和 `allow` 不在这里核：那要注册表和提供方的契约描述，归装的那一步（0238）。
 */

/**
 * 列出来的那一条：在线装是总清单里的条目，装种子是核过签名的 `seeds.json` 里的那一条（需求 0268）。只用得到版本、种类和包文件，
 * 不要整条条目：「列为 system」两种来源一个口径核。`platform` 是这台主机的平台（`darwin-arm64` 这种）。
 */
export interface ListedPackage {
  readonly id: PluginId;
  readonly entry: Pick<PluginEntry, 'version' | 'kind' | 'files'>;
  readonly platform: string;
}

/** 核包要对照的：软件认的公钥（开发版是 null，当没有签名）、在线装时的条目、软件两侧的插件接口级别范围。 */
export interface PackageExpectation {
  readonly publicKey: string | null;
  readonly listed?: ListedPackage;
  readonly pluginApi: { readonly host: PluginApiRange; readonly page: PluginApiRange };
}

/** 核包的结果：过了给出产物清单和按签名算出的插件种类；没过给出给界面看的诊断。 */
export type VerifyResult =
  | { readonly ok: true; readonly manifest: ProductManifest; readonly kind: PluginKind }
  | { readonly ok: false; readonly problem: PluginDiagnosticInfo };

type Failure = Extract<VerifyResult, { ok: false }>;

const SIDES = ['host', 'page'] as const;

function failure(code: string, params?: Record<string, string | number>): Failure {
  return params === undefined
    ? { ok: false, problem: { code } }
    : { ok: false, problem: { code, params } };
}

function mismatch(field: string): Failure {
  return failure('package-mismatch', { field });
}

function checkPackageHash(
  unpacked: Unpacked,
  listed: ListedPackage | undefined,
): Failure | undefined {
  if (listed === undefined) {
    return undefined;
  }
  const file = pluginFileOf(listed.entry, listed.platform);
  if (file === undefined) {
    return mismatch('file');
  }
  const problem = packageHashProblem(unpacked.sha256, file.sha256);
  return problem === undefined ? undefined : { ok: false, problem };
}

/** 插件的种类按清单和签名算（设计第 5.6 节）：清单写系统的是系统插件，签着我们的名是官方插件，别的是个人插件。 */
export function kindOf(manifest: ProductManifest, signature: SignatureState): PluginKind {
  if (manifest.kind === 'system') {
    return 'system';
  }
  return signature === 'valid' ? 'official' : 'personal';
}

function checkListing(
  manifest: ProductManifest,
  kind: PluginKind,
  listed: ListedPackage | undefined,
): Failure | undefined {
  if (listed === undefined) {
    return undefined;
  }
  const file = pluginFileOf(listed.entry, listed.platform);
  const mismatches: [string, boolean][] = [
    ['id', manifest.id !== listed.id],
    ['version', manifest.version !== listed.entry.version],
    ['fingerprint', manifest.fingerprint !== file?.fingerprint],
    ['kind', kind !== listed.entry.kind],
  ];
  const field = mismatches.find(([, isDifferent]) => isDifferent)?.[0];
  return field === undefined ? undefined : mismatch(field);
}

function identityProblemOf(
  manifest: ProductManifest,
  signature: SignatureState,
  isListedAsSystem: boolean,
): PluginDiagnosticInfo | undefined {
  const isSignedByUs = signature === 'valid';
  if (manifest.id.startsWith(OFFICIAL_PLUGIN_ID_PREFIX) && !isSignedByUs) {
    return { code: 'impostor' };
  }
  // id 前缀由清单 schema 守着（系统插件的 id 必须以它开头）；这里补另外两条
  if (manifest.kind === 'system' && !(isSignedByUs && isListedAsSystem)) {
    return { code: 'system-not-trusted' };
  }
  return undefined;
}

function checkIdentity(
  manifest: ProductManifest,
  signature: SignatureState,
  listed: ListedPackage | undefined,
): Failure | undefined {
  const problem = identityProblemOf(manifest, signature, listed?.entry.kind === 'system');
  if (problem !== undefined) {
    return { ok: false, problem };
  }
  return checkListing(manifest, kindOf(manifest, signature), listed);
}

/**
 * 插件构建时用的接口级别（清单或总清单条目里的 `pluginApi`）落不落在本机这一边的范围里：比最新的还新要更新软件
 * （`api-too-new`），比最老的还老要更新插件（`api-too-old`）。装、加载前核包和市场列表算能不能装都用这一份。
 */
export function pluginApiProblemOf(
  used: ProductManifest['pluginApi'],
  ranges: PackageExpectation['pluginApi'],
): PluginDiagnosticInfo | undefined {
  for (const side of SIDES) {
    const required = used[side];
    if (required === undefined) {
      continue;
    }
    const range = ranges[side];
    if (required > range.level) {
      return { code: 'api-too-new', params: { side, required, available: range.level } };
    }
    if (required < range.minLevel) {
      return { code: 'api-too-old', params: { side, built: required, minimum: range.minLevel } };
    }
  }
  return undefined;
}

/**
 * 装好的一版加载前再过 ④ 的身份和 ⑤ 的接口级别（设计第 10.2 节）：插件仓核过文件以后签名的情况可能变了（比如官方插件
 * 的 `plugin.sig` 被删了，`verifyBeforeLoad` 照样过）。总清单条目只在装的那一步比，装上时它已经是系统插件，这里不再比。
 */
export function loadProblemOf(
  manifest: ProductManifest,
  signature: SignatureState,
  pluginApi: PackageExpectation['pluginApi'],
): PluginDiagnosticInfo | undefined {
  return (
    identityProblemOf(manifest, signature, true) ??
    pluginApiProblemOf(manifest.pluginApi, pluginApi)
  );
}

/**
 * 五关核一个拆好的包（见文件开头）。
 * @throws 拆出来的目录不在、读不了时（系统错误原样抛出）
 */
export async function verifyPluginPackage(
  unpacked: Unpacked,
  expectation: PackageExpectation,
): Promise<VerifyResult> {
  const hashFailure = checkPackageHash(unpacked, expectation.listed);
  if (hashFailure !== undefined) {
    return hashFailure;
  }
  const files = await verifyPluginFiles(unpacked.directory, expectation.publicKey);
  if (!files.ok) {
    if (files.problem === 'signature') {
      return failure('bad-signature');
    }
    const params =
      files.file === undefined
        ? { reason: files.problem }
        : { reason: files.problem, file: files.file };
    return failure('bad-package', params);
  }
  const { manifest, signature } = files;
  const identityFailure = checkIdentity(manifest, signature, expectation.listed);
  if (identityFailure !== undefined) {
    return identityFailure;
  }
  const apiProblem = pluginApiProblemOf(manifest.pluginApi, expectation.pluginApi);
  if (apiProblem !== undefined) {
    return { ok: false, problem: apiProblem };
  }
  return { ok: true, manifest, kind: kindOf(manifest, signature) };
}
