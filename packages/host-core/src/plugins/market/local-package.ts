import { rm, stat } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { invalidArgument, remoteErrorOf } from '../../fs/fs-errors.ts';
import {
  MAX_UNPACKED_BYTES,
  type PackageExpectation,
  unpackPluginPackage,
  verifyPluginPackage,
  type VerifyResult,
} from '../package/plugin-package.ts';
import type { PluginStore } from '../store/plugin-store.ts';
import type { FetchedPlugin } from './fetch-verified.ts';

/** 读一个本地插件包要的东西。 */
interface LocalPackageInput {
  /** 包在这台主机上的绝对路径（先过 {@link assertImportablePath}）。 */
  readonly path: string;
  readonly store: Pick<PluginStore, 'paths' | 'ensureStaging'>;
  /** 软件认的公钥、两侧插件接口级别的范围；本地导入没有总清单条目可对照。 */
  readonly expectation: Omit<PackageExpectation, 'listed'>;
  /** 这台主机的平台（`darwin-arm64` 这种）。 */
  readonly platform: string;
}

/**
 * `importLocal` 当场能挡的（需求 0256 已定的默认）：不是绝对路径、不是普通文件、比解包的上限还大回 `INVALID_INPUT`，不在回
 * `NOT_FOUND`，读不了回 `PERMISSION_DENIED`。只看，不动这个文件。
 * @throws 见上；别的系统错误原样抛出
 */
export async function assertImportablePath(path: string): Promise<void> {
  if (!isAbsolute(path)) {
    throw invalidArgument(`插件包的路径要写成绝对路径：${path}`);
  }
  let stats: Awaited<ReturnType<typeof stat>>;
  try {
    stats = await stat(path);
  } catch (error) {
    throw remoteErrorOf(error, path);
  }
  if (!stats.isFile()) {
    throw invalidArgument(`不是一个文件：${path}`);
  }
  if (stats.size > MAX_UNPACKED_BYTES) {
    throw invalidArgument(`插件包太大（${String(stats.size)} 字节）：${path}`);
  }
}

// 产物清单写了平台（带原生模块的包）而且不是这台主机的：在线装按条目取本机的包，导入只能在这里核（需求 0256 出入第 6 条）
function platformProblemOf(
  verified: Extract<VerifyResult, { ok: true }>,
  platform: string,
): Extract<VerifyResult, { ok: false }> | undefined {
  const built = verified.manifest.platform;
  if (built === undefined || built === platform) {
    return undefined;
  }
  return { ok: false, problem: { code: 'no-package-for-platform', params: { platform, built } } };
}

/**
 * 本地导入的入口那一层（需求 0256，设计第 10.9 节）：把包拆进 `staging/unpack-*`（跟在线装同一个 `unpackPluginPackage`，
 * 不带 sha256，没有条目可对）、五关校验（`verifyPluginPackage`，不带条目：`openatelier.` 开头没签名、系统插件一律拒）、
 * 再核平台。没过的删掉解开的目录、回诊断；选的那个包只读，不挪不删。
 * @throws 读不了包、写不了暂存目录、核的时候读不了解开的目录（系统错误原样抛出）
 */
export async function readLocalPackage(input: LocalPackageInput): Promise<FetchedPlugin> {
  const { store } = input;
  await store.ensureStaging();
  const unpacked = await unpackPluginPackage(input.path, store.paths.staging);
  if (!unpacked.ok) {
    return unpacked;
  }
  let verified: VerifyResult;
  try {
    verified = await verifyPluginPackage(unpacked, input.expectation);
  } catch (error) {
    await rm(unpacked.directory, { recursive: true, force: true });
    throw error;
  }
  if (!verified.ok) {
    await rm(unpacked.directory, { recursive: true, force: true });
    return verified;
  }
  const wrongPlatform = platformProblemOf(verified, input.platform);
  if (wrongPlatform !== undefined) {
    await rm(unpacked.directory, { recursive: true, force: true });
    return wrongPlatform;
  }
  return {
    ok: true,
    directory: unpacked.directory,
    manifest: verified.manifest,
    kind: verified.kind,
  };
}
