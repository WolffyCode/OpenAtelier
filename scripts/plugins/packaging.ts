/**
 * 打一个插件包（需求 0241，设计第 8.2、10.7 节）：构建 → 记录登记 → 产物清单 → 指纹 → 跟上一次发布的比；一样就停（不出包、
 * 不涨号），不一样才算版本号、写进清单、打 zip，再把打出来的包自己拆、自己核一遍。出的包不带签名：签名是单独一步
 * （`signing.ts`），这一步跑插件代码（构建、记录登记），所以碰不到私钥。版本号由调用方交进来（命令行从 Git 历史算），
 * 这里不碰 Git。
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
import { MANIFEST_FILE, writeZip } from '@openatelier/host-core/plugin-package';
import type { ProductManifest, SourceManifest } from '@openatelier/protocol';
import { pluginManifestNameOf, pluginPackageNameOf } from '../release/release-tags.ts';
import { buildPluginParts } from './build-plugin.ts';
import { fingerprintOfManifest, sha256Of } from './fingerprint.ts';
import {
  packageScriptProblemsOf,
  type PluginDirectory,
  readPluginDirectory,
} from './plugin-directory.ts';
import { checkSourceManifest, productCoreOf, type ProductCore } from './product-manifest.ts';
import { readSettingsPagesPoint } from './settings-pages-point.ts';
import type { PluginRelease } from './plugin-units.ts';
import { recordRegistrations } from './record-registrations.ts';
import { PackagingError, selfCheckPackage } from './self-check.ts';

/** 打包要的东西。 */
export interface PackageRequest {
  readonly directory: string;
  readonly outDirectory: string;
  /** 上一次发布的指纹：一样就不出包。 */
  readonly previousFingerprint?: string;
  /** 指纹变了才调：算这一版的版本号。 */
  readonly releaseOf: (id: string) => PluginRelease;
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

export function manifestBytesOf(manifest: ProductManifest): Buffer {
  return Buffer.from(`${JSON.stringify(manifest, null, JSON_INDENT)}\n`);
}

/** 构建好的一个插件：没有版本号的产物清单、进包的文件和它们的 sha256、指纹。 */
export interface BuiltProduct {
  readonly id: string;
  readonly core: ProductCore;
  readonly files: ReadonlyMap<string, Buffer>;
  readonly fileHashes: Readonly<Record<string, string>>;
  readonly fingerprint: string;
}

/**
 * 打包和开发版的仓库插件共用的一条（设计第 12 节）：读源清单、核 `package.json` 没有 `scripts` → 构建 → 记录登记 → 产物清单 → 文件表和指纹。
 * `workDirectory` 是调用方的临时目录，构建、记录的中间产物放在里面。
 * @throws {@link PackagingError} 源清单、登记对不上、`package.json` 带 `scripts` 时；构建失败时 Vite 的错误原样抛出
 */
export async function buildProduct(
  directory: string,
  workDirectory: string,
): Promise<BuiltProduct> {
  const plugin = readPluginDirectory(directory);
  const { id } = checkedSourceOf(plugin);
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
    settingsPagesPoint: readSettingsPagesPoint(),
  });
  if (!core.ok) {
    throw new PackagingError(core.problems);
  }
  const files = new Map(built.files);
  passthroughFiles(plugin.directory, files);
  const fileHashes = Object.fromEntries([...files].map(([path, bytes]) => [path, sha256Of(bytes)]));
  return {
    id,
    core: core.manifest,
    files,
    fileHashes,
    fingerprint: fingerprintOfManifest(core.manifest, fileHashes),
  };
}

/**
 * 构建之前先核的：源清单过第 2 版的检查，`package.json` 没有 `scripts`。
 * @throws {@link PackagingError} 有一样不对时（全部列出来）
 */
function checkedSourceOf(plugin: PluginDirectory): SourceManifest {
  const source = checkSourceManifest(plugin.rawManifest);
  const problems = [
    ...(source.ok ? [] : source.problems),
    ...packageScriptProblemsOf(plugin.directory),
  ];
  if (!source.ok || problems.length > 0) {
    throw new PackagingError(problems);
  }
  return source.manifest;
}

/**
 * 打一个插件包，见文件开头。`outDirectory` 放包和产物清单（`<id>-<版本>.oaplugin`、`<id>-<版本>.plugin.json`）。
 * @throws {@link PackagingError} 源清单、登记对不上、自查没过时；构建失败时 Vite 的错误原样抛出
 */
export async function packagePlugin(request: PackageRequest): Promise<PackageResult> {
  const workDirectory = mkdtempSync(join(tmpdir(), 'openatelier-package-'));
  try {
    const { id, core, files, fileHashes, fingerprint } = await buildProduct(
      request.directory,
      workDirectory,
    );
    if (fingerprint === request.previousFingerprint) {
      return { id, fingerprint, publish: false };
    }
    const release = request.releaseOf(id);
    const manifest: ProductManifest = {
      ...core,
      files: fileHashes,
      fingerprint,
      version: release.version,
      build: release.build,
      changes: [...release.changes],
    };
    // 先打在临时目录里自查，过了才放进输出目录：自查没过不留一个坏包让流水线拿去发
    const packageName = pluginPackageNameOf(id, release.version);
    const draft = join(workDirectory, packageName);
    const manifestBytes = manifestBytesOf(manifest);
    await writeZip(draft, [
      ...[...files].map(([path, bytes]) => ({ path, bytes })),
      { path: MANIFEST_FILE, bytes: manifestBytes },
    ]);
    await selfCheckPackage(draft, workDirectory, null);
    mkdirSync(request.outDirectory, { recursive: true });
    const file = join(request.outDirectory, packageName);
    const manifestFile = join(request.outDirectory, pluginManifestNameOf(id, release.version));
    copyFileSync(draft, file);
    writeFileSync(manifestFile, manifestBytes);
    return { id, fingerprint, publish: true, version: release.version, file, manifestFile };
  } finally {
    // 构建、记录用的临时目录，不是用户的东西
    rmSync(workDirectory, { recursive: true, force: true });
  }
}
