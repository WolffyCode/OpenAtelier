/**
 * `pnpm package:app --result <文件>` 写下的打包结果（需求 0184）：发布流水线从这里拿版本、最低系统版本、插件接口级别、
 * 数据格式号和 zip，不去产物目录里找，也不另写一份常量。写和读都在这里，格式只此一处。
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { appEntrySchema, type ReleaseFile, releaseFileSchema } from '@openatelier/protocol';

const PACKAGE_RESULT_FORMAT = 1;

/** 打好的一个包。 */
export interface PackageResult {
  readonly format: typeof PACKAGE_RESULT_FORMAT;
  /** 完整版本号，比如 `0.3.1-beta`。 */
  readonly version: string;
  readonly commit: string;
  /** 软件条目 `files` 里的键，比如 `darwin-arm64`。 */
  readonly platform: string;
  readonly minimumOS: string;
  readonly pluginApi: { readonly level: number; readonly minLevel: number };
  readonly dataFormats: { readonly canvas: number };
  readonly zip: ReleaseFile & { readonly path: string };
}

const appPartSchema = appEntrySchema.pick({
  version: true,
  commit: true,
  minimumOS: true,
  pluginApi: true,
  dataFormats: true,
});

export function writePackageResult(file: string, result: Omit<PackageResult, 'format'>): void {
  writeFileSync(file, `${JSON.stringify({ format: PACKAGE_RESULT_FORMAT, ...result })}\n`);
}

/**
 * @throws 文件读不出、格式号不认识、字段不对时
 */
export function readPackageResult(file: string): PackageResult {
  const record: unknown = JSON.parse(readFileSync(file, 'utf8'));
  const field = (name: string): unknown => Reflect.get(Object(record), name);
  const zip = field('zip');
  const zipPath: unknown = Reflect.get(Object(zip), 'path');
  const appPart = appPartSchema.safeParse(record);
  const zipFile = releaseFileSchema.safeParse(zip);
  const platform = field('platform');
  const isWellFormed =
    field('format') === PACKAGE_RESULT_FORMAT &&
    typeof platform === 'string' &&
    typeof zipPath === 'string' &&
    appPart.success &&
    zipFile.success;
  if (!isWellFormed) {
    throw new Error(`${file} 不是 package:app --result 写的格式`);
  }
  return {
    format: PACKAGE_RESULT_FORMAT,
    platform,
    ...appPart.data,
    zip: { ...zipFile.data, path: zipPath },
  };
}

/**
 * 跟打包结果放在同一个目录里的那个 zip。工作流产物从打包的机器传到发布的机器以后，结果里写的绝对路径已经不对了，
 * 所以按文件名在结果旁边找，并核一遍大小和 sha256：传过来的就是打包时核过的那一个。
 * @throws 文件名带目录、找不到、大小或 sha256 对不上时
 */
export function zipBesideResult(resultFile: string, result: PackageResult): string {
  // 文件名是从工作流产物里读出来的，拼进路径之前先挡掉带目录的
  if (basename(result.zip.name) !== result.zip.name) {
    throw new Error(`打包结果里的 zip 文件名「${result.zip.name}」带了目录`);
  }
  const zipFile = join(dirname(resultFile), result.zip.name);
  const bytes = readFileSync(zipFile);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  if (bytes.length !== result.zip.size || sha256 !== result.zip.sha256) {
    throw new Error(`${zipFile} 跟打包结果里写的大小、sha256 对不上`);
  }
  return zipFile;
}
