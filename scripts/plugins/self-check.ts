/**
 * 打包、签名两步都要的：出错时说清哪里不对，以及把打出来的包自己拆、自己核一遍（需求 0241）。签名那一步只能引这里，
 * 不能引 `packaging.ts`：那边连着 Vite 和记录登记，签名那步一样都不碰。
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  MANIFEST_FILE,
  SIGNATURE_FILE,
  unpackPluginPackage,
  verifyPluginPackage,
} from '@openatelier/host-core/plugin-package';
import { PLUGIN_API_LEVELS } from '@openatelier/sdk';

/** 打包或签名失败：一串说清哪里不对的问题。 */
export class PackagingError extends Error {
  readonly problems: readonly string[];

  constructor(problems: readonly string[]) {
    super(problems.join('\n'));
    this.problems = problems;
  }
}

/** 命令行上报错：打包、签名没过的每条问题列成一行，别的错误原样。 */
export function readablePackagingError(error: unknown): unknown {
  if (!(error instanceof PackagingError)) {
    return error;
  }
  return new Error(`\n${error.problems.map((problem) => `- ${problem}`).join('\n')}`, {
    cause: error,
  });
}

/** 身份那一关的两种拒：自查时没有总清单条目，没签名时官方 id 也过不了，这两种自查不当失败。 */
const IDENTITY_ONLY_CODES: ReadonlySet<string> = new Set(['impostor', 'system-not-trusted']);

/**
 * 把包 `file` 拆到 `workDirectory/self-check/` 再用 `verifyPluginPackage` 核：拆得开，签名（给了 `publicKey` 时）、每个文件、
 * 多余文件都对。身份那一关要总清单条目，自查没有：没签名时官方 id 拒成 impostor、系统插件不管签没签都拒成
 * system-not-trusted，这两种放过；身份那关一拒，第五关（接口级别）就不跑了，不过接口级别是构建时按 `PLUGIN_API_LEVELS`
 * 写的，总在软件公布的范围里，不另核。所以给了 `publicKey`、包却没签名，这里也过：要确认签了名的，自己再核
 * `signatureBytes`。核过了回包里 `plugin.json`（产物清单）和 `plugin.sig`（没有是 null）的原始字节。
 * @throws {@link PackagingError} 拆不开、核不过时
 */
export async function selfCheckPackage(
  file: string,
  workDirectory: string,
  publicKey: string | null,
): Promise<{ readonly manifestBytes: Buffer; readonly signatureBytes: Buffer | null }> {
  const unpacked = await unpackPluginPackage(file, join(workDirectory, 'self-check'));
  if (!unpacked.ok) {
    throw new PackagingError([`打出来的包自己拆不开：${JSON.stringify(unpacked.problem)}`]);
  }
  const verified = await verifyPluginPackage(unpacked, { publicKey, pluginApi: PLUGIN_API_LEVELS });
  if (verified.ok || IDENTITY_ONLY_CODES.has(verified.problem.code)) {
    const signatureFile = join(unpacked.directory, SIGNATURE_FILE);
    return {
      manifestBytes: readFileSync(join(unpacked.directory, MANIFEST_FILE)),
      signatureBytes: existsSync(signatureFile) ? readFileSync(signatureFile) : null,
    };
  }
  throw new PackagingError([`打出来的包自己核不过：${JSON.stringify(verified.problem)}`]);
}
