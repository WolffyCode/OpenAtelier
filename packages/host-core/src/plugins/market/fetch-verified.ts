import { rm } from 'node:fs/promises';
import type {
  PluginDiagnosticInfo,
  PluginEntry,
  PluginId,
  PluginKind,
  ProductManifest,
} from '@openatelier/protocol';
import {
  type PackageExpectation,
  type Unpacked,
  unpackPluginPackage,
  verifyPluginPackage,
  type VerifyResult,
} from '../package/plugin-package.ts';
import type { PluginStore } from '../store/plugin-store.ts';
import type { PluginDownloads } from './plugin-downloads.ts';

/** 下好、核过的一版：解开的目录（在 `staging/unpack-*` 下，交给插件仓 `place`）、产物清单、按签名算出的种类。 */
export type FetchedPlugin =
  | {
      readonly ok: true;
      readonly directory: string;
      readonly manifest: ProductManifest;
      readonly kind: PluginKind;
    }
  | { readonly ok: false; readonly problem: PluginDiagnosticInfo };

/** 下一版、核一版要的东西。 */
interface FetchInput {
  readonly downloads: PluginDownloads;
  readonly store: Pick<PluginStore, 'paths' | 'ensureStaging'>;
  readonly id: PluginId;
  /** 总清单里这一版的条目：包的 sha256、指纹、种类都对照它。 */
  readonly entry: PluginEntry;
  /** 软件认的公钥、两侧插件接口级别的范围。 */
  readonly expectation: Omit<PackageExpectation, 'listed'>;
  readonly signal: AbortSignal;
  readonly onProgress: (received: number, total: number) => void;
}

/**
 * 核一个解开的包（`verifyPluginPackage`）：没过、核的时候抛了，都删掉解开的目录；过了的目录留给调用方换上或清掉。在线装、
 * 本地导入共用（需求 0256 一审 S3）。
 * @throws 核的时候读不了解开的目录（系统错误原样抛出）
 */
export async function verifyUnpackedPlugin(
  unpacked: Unpacked,
  expectation: PackageExpectation,
): Promise<VerifyResult> {
  let verified: VerifyResult;
  try {
    verified = await verifyPluginPackage(unpacked, expectation);
  } catch (error) {
    await rm(unpacked.directory, { recursive: true, force: true });
    throw error;
  }
  if (!verified.ok) {
    await rm(unpacked.directory, { recursive: true, force: true });
  }
  return verified;
}

/**
 * 在线装的下载和五关校验（设计第 10.4 节，需求 0244）：下包 → 按条目的 sha256 拆包（第一关，K2 的 `unpackPluginPackage`）→
 * 签名、文件表、多余文件、跟条目对得上、系统插件身份、接口级别（K2 的 `verifyPluginPackage`）。哪一关没过都删掉下的包和
 * 解开的目录，回诊断，插件仓什么都没变。取消、断网照 {@link PluginDownloads.download} 抛。
 */
export async function fetchVerifiedPlugin(input: FetchInput): Promise<FetchedPlugin> {
  const { downloads, store, id, entry } = input;
  const downloaded = await downloads.download(entry, {
    signal: input.signal,
    onProgress: input.onProgress,
  });
  await store.ensureStaging();
  const unpacked = await unpackPluginPackage(downloaded.file, store.paths.staging, {
    expectedSha256: downloaded.sha256,
  });
  if (!unpacked.ok) {
    await downloads.discard(entry);
    return unpacked;
  }
  // 核的时候抛了（目录读不了这类）：解开的目录删掉，下的包留着、下次再核
  const verified = await verifyUnpackedPlugin(unpacked, {
    ...input.expectation,
    listed: { id, entry, platform: downloads.platform },
  });
  if (!verified.ok) {
    await downloads.discard(entry);
    return verified;
  }
  return {
    ok: true,
    directory: unpacked.directory,
    manifest: verified.manifest,
    kind: verified.kind,
  };
}
