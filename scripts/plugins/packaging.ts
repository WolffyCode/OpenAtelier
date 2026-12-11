/**
 * 打一个插件包（需求 0241，设计第 8.2、10.7 节）：构建 → 记录登记 → 产物清单 → 指纹 → 跟上一次发布的比；一样就停（不出包、
 * 不涨号），不一样才算版本号、写进清单、签名、打 zip，再把打出来的包自己拆、自己核一遍。
 * 版本号、签名都由调用方交进来（命令行从 Git 历史算、从环境变量拿私钥），这里不碰 Git 和密钥。
 */
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  MANIFEST_FILE,
  SIGNATURE_FILE,
  unpackPluginPackage,
  verifyPluginPackage,
  writeZip,
  type ZipSource,
} from '@openatelier/host-core/plugin-package';
import type { ProductManifest } from '@openatelier/protocol';
import { PLUGIN_API_LEVELS } from '@openatelier/sdk';
import { buildPluginParts } from './build-plugin.ts';
import { fingerprintOf, sha256Of } from './fingerprint.ts';
import { readPluginDirectory } from './plugin-directory.ts';
import { checkSourceManifest, productCoreOf } from './product-manifest.ts';
import type { PluginRelease } from './plugin-units.ts';
import { recordRegistrations } from './record-registrations.ts';

/** 打包要的东西。 */
export interface PackageRequest {
  readonly directory: string;
  readonly outDirectory: string;
  /** 上一次发布的指纹：一样就不出包。 */
  readonly previousFingerprint?: string;
  /** 指纹变了才调：算这一版的版本号。 */
  readonly releaseOf: (id: string) => PluginRelease;
  /** 有就签名：签 `plugin.json` 的原始字节，回签名文件的内容；`publicKey` 是自查时核签名用的那一把。 */
  readonly signing?: { readonly sign: (bytes: Buffer) => Buffer; readonly publicKey: string };
}

/** 打包的结果，命令行原样打成一行 JSON。 */
export type PackageResult =
  | { readonly id: string; readonly fingerprint: string; readonly publish: false }
  | {
      readonly id: string;
      readonly fingerprint: string;
      readonly publish: true;
      readonly version: string;
      readonly file: string;
      readonly manifestFile: string;
    };

/** 打包失败：一串说清哪里不对的问题。 */
export class PackagingError extends Error {
  readonly problems: readonly string[];

  constructor(problems: readonly string[]) {
    super(problems.join('\n'));
    this.problems = problems;
  }
}

const PACKAGE_EXTENSION = '.oaplugin';
const MANIFEST_SUFFIX = '.plugin.json';
const JSON_INDENT = 2;
/** 原样进包的说明文件（在插件目录里有才带）。 */
const PASSTHROUGH_FILES = ['LICENSE', 'THIRD_PARTY_NOTICES.md'] as const;

function passthroughFiles(directory: string, files: Map<string, Buffer>): void {
  for (const name of PASSTHROUGH_FILES) {
    const path = join(directory, name);
    if (existsSync(path)) {
      files.set(name, readFileSync(path));
    }
  }
}

function manifestBytesOf(manifest: ProductManifest): Buffer {
  return Buffer.from(`${JSON.stringify(manifest, null, JSON_INDENT)}\n`);
}

function packageSources(
  manifestBytes: Buffer,
  files: ReadonlyMap<string, Buffer>,
  signing: PackageRequest['signing'],
): ZipSource[] {
  const sources: ZipSource[] = [
    ...[...files].map(([path, bytes]) => ({ path, bytes })),
    { path: MANIFEST_FILE, bytes: manifestBytes },
  ];
  if (signing !== undefined) {
    sources.push({ path: SIGNATURE_FILE, bytes: signing.sign(manifestBytes) });
  }
  return sources;
}

async function selfCheck(
  file: string,
  workDirectory: string,
  publicKey: string | null,
): Promise<void> {
  const unpacked = await unpackPluginPackage(file, join(workDirectory, 'self-check'));
  if (!unpacked.ok) {
    throw new PackagingError([`打出来的包自己拆不开：${JSON.stringify(unpacked.problem)}`]);
  }
  const verified = await verifyPluginPackage(unpacked, {
    publicKey,
    pluginApi: PLUGIN_API_LEVELS,
  });
  // 系统插件、官方 id 的包要等总清单条目和我们的签名才过得了身份那一关，自查只看前面几关和接口级别
  const isIdentityOnly =
    !verified.ok && ['impostor', 'system-not-trusted'].includes(verified.problem.code);
  if (!verified.ok && !isIdentityOnly) {
    throw new PackagingError([`打出来的包自己核不过：${JSON.stringify(verified.problem)}`]);
  }
}

/**
 * 打一个插件包，见文件开头。`outDirectory` 放包和产物清单（`<id>-<版本>.oaplugin`、`<id>-<版本>.plugin.json`）。
 * @throws {@link PackagingError} 源清单、登记对不上、自查没过时；构建失败时 Vite 的错误原样抛出
 */
export async function packagePlugin(request: PackageRequest): Promise<PackageResult> {
  const plugin = readPluginDirectory(request.directory);
  const source = checkSourceManifest(plugin.rawManifest);
  if (!source.ok) {
    throw new PackagingError(source.problems);
  }
  const { id } = source.manifest;
  const workDirectory = mkdtempSync(join(tmpdir(), 'openatelier-package-'));
  try {
    const built = await buildPluginParts(plugin, join(workDirectory, 'build'));
    const recording = await recordRegistrations({ ...plugin, id }, join(workDirectory, 'record'));
    if (!recording.ok) {
      throw new PackagingError([`记录登记（${recording.step}）：${recording.message}`]);
    }
    const core = productCoreOf({
      rawManifest: plugin.rawManifest,
      entries: plugin.entries,
      hasStyle: built.hasStyle,
      recording,
      imports: built.imports,
    });
    if (!core.ok) {
      throw new PackagingError(core.problems);
    }
    const files = new Map(built.files);
    passthroughFiles(plugin.directory, files);
    const fileHashes = Object.fromEntries(
      [...files].map(([path, bytes]) => [path, sha256Of(bytes)]),
    );
    const fingerprint = fingerprintOf(core.manifest, fileHashes);
    if (fingerprint === request.previousFingerprint) {
      return { id, fingerprint, publish: false };
    }
    const release = request.releaseOf(id);
    const manifest: ProductManifest = {
      ...core.manifest,
      files: fileHashes,
      fingerprint,
      version: release.version,
      build: release.build,
      changes: [...release.changes],
    };
    // 先打在临时目录里自查，过了才放进输出目录：自查没过不留一个坏包让流水线拿去发
    const baseName = `${id}-${release.version}`;
    const draft = join(workDirectory, `${baseName}${PACKAGE_EXTENSION}`);
    const manifestBytes = manifestBytesOf(manifest);
    await writeZip(draft, packageSources(manifestBytes, files, request.signing));
    await selfCheck(draft, workDirectory, request.signing?.publicKey ?? null);
    mkdirSync(request.outDirectory, { recursive: true });
    const file = join(request.outDirectory, `${baseName}${PACKAGE_EXTENSION}`);
    const manifestFile = join(request.outDirectory, `${baseName}${MANIFEST_SUFFIX}`);
    copyFileSync(draft, file);
    writeFileSync(manifestFile, manifestBytes);
    return { id, fingerprint, publish: true, version: release.version, file, manifestFile };
  } finally {
    // 构建、记录用的临时目录，不是用户的东西
    rmSync(workDirectory, { recursive: true, force: true });
  }
}
