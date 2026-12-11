/**
 * `pnpm package:app --result <文件>` 写下的打包结果（需求 0184）：发布流水线从这里拿版本、最低系统版本、两边的插件接口级别、
 * 数据格式号和 zip，不去产物目录里找，也不另写一份常量。写和读都在这里，格式只此一处。
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  appEntrySchema,
  type PluginApiRange,
  type ReleaseFile,
  releaseFileSchema,
} from '@openatelier/protocol';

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
  /** 对客户端内核的插件接口级别。 */
  readonly pluginApi: PluginApiRange;
  /** 对主机内核的插件接口级别（需求 0249）：这次打的包一定有，总清单按它算插件的 `minApp`。 */
  readonly hostPluginApi: PluginApiRange;
  readonly dataFormats: { readonly canvas: number };
  readonly zip: ReleaseFile & { readonly path: string };
}

const appPartSchema = appEntrySchema
  .pick({
    version: true,
    commit: true,
    minimumOS: true,
    pluginApi: true,
    hostPluginApi: true,
    dataFormats: true,
  })
  .required({ hostPluginApi: true });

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
 * 所以按文件名在结果旁边找，并核一遍大小和 sha256：传过来的就是打包时核过的那一个。文件名带不带目录不用在这里管：
 * `readPackageResult` 按 `releaseFileSchema` 解析时就挡掉了（只许字母、数字和 `. _ + -`）。
 * @throws 找不到、大小或 sha256 对不上时
 */
export function zipBesideResult(resultFile: string, result: PackageResult): string {
  const zipFile = join(dirname(resultFile), result.zip.name);
  const bytes = readFileSync(zipFile);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  if (bytes.length !== result.zip.size || sha256 !== result.zip.sha256) {
    throw new Error(`${zipFile} 跟打包结果里写的大小、sha256 对不上`);
  }
  return zipFile;
}
