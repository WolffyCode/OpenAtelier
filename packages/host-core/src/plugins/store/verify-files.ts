import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import {
  productManifestSchema,
  type PluginDiagnosticInfo,
  type ProductManifest,
} from '@openatelier/protocol';
import type { PluginDiagnosticCode } from '@openatelier/sdk';
import { mapConcurrently } from '../../fs/concurrency.ts';
import { systemErrorCodeOf } from '../../fs/fs-errors.ts';
import { isSignedBy, signatureOf } from '../../updates/release-signing.ts';

/** 产物清单、签名在包里（和版本目录里）的文件名。 */
export const MANIFEST_FILE = 'plugin.json';
const SIGNATURE_FILE = 'plugin.sig';

/**
 * 签名的情况：`valid` 用认的那把公钥核得过；`none` 没有 `plugin.sig`，或者没有公钥可核（开发版，`publicKey` 是 null）。
 * 签名核不过、格式不对不在这里：那是校验失败。
 */
type SignatureState = 'valid' | 'none';

/** 核一个插件目录的结果：过了给出产物清单和签名的情况；没过给出诊断（设计第 10.2 节、第 8.3 节）。 */
export type FilesVerification =
  | { readonly ok: true; readonly manifest: ProductManifest; readonly signature: SignatureState }
  | { readonly ok: false; readonly problem: PluginDiagnosticInfo };

type TamperReason = 'changed' | 'missing' | 'extra' | 'not-a-file';

const MISSING_FILE = 'ENOENT';
// 引擎包约 1.85 万个文件：同时读的文件数，别一次开出上万个句柄
const HASH_CONCURRENCY = 16;
const POSIX_SEPARATOR = '/';

function problemOf(code: PluginDiagnosticCode, params?: Record<string, string>): FilesVerification {
  const problem = params === undefined ? { code } : { code, params };
  return { ok: false, problem };
}

function tampered(file: string, reason: TamperReason): FilesVerification {
  return problemOf('files-tampered', { file, reason });
}

/**
 * 把目录里的普通文件收进 `files`（相对路径，用 `/` 分开），碰到第一个既不是文件也不是目录的东西（符号链接这类）
 * 就停下、回它的路径。用 lstat 的结果、不跟进符号链接：链接指向哪都不算这个插件的文件。
 */
async function listFiles(
  root: string,
  relative: string,
  files: string[],
): Promise<string | undefined> {
  const entries = await readdir(join(root, relative), { withFileTypes: true });
  for (const entry of entries) {
    const path = relative === '' ? entry.name : `${relative}${POSIX_SEPARATOR}${entry.name}`;
    if (entry.isDirectory()) {
      const oddEntry = await listFiles(root, path, files);
      if (oddEntry !== undefined) {
        return oddEntry;
      }
    } else if (entry.isFile()) {
      files.push(path);
    } else {
      return path;
    }
  }
  return undefined;
}

async function sha256Of(path: string): Promise<string> {
  const hash = createHash('sha256');
  await pipeline(createReadStream(path), hash);
  return hash.digest('hex');
}

async function readSignature(directory: string): Promise<Buffer | undefined> {
  try {
    return await readFile(join(directory, SIGNATURE_FILE));
  } catch (error) {
    if (systemErrorCodeOf(error) === MISSING_FILE) {
      return undefined;
    }
    throw error;
  }
}

function parseManifest(bytes: Buffer): ProductManifest | undefined {
  let json: unknown;
  try {
    json = JSON.parse(bytes.toString('utf8'));
  } catch {
    // 不是 JSON：跟格式不对一样，回 undefined 由调用方报「清单读不出」
    return undefined;
  }
  const parsed = productManifestSchema.safeParse(json);
  return parsed.success ? parsed.data : undefined;
}

function signatureStateOf(
  manifestBytes: Buffer,
  signatureFile: Buffer | undefined,
  publicKey: string | null,
): SignatureState | 'bad' {
  if (signatureFile === undefined || publicKey === null) {
    return 'none';
  }
  const signature = signatureOf(signatureFile);
  if (signature === undefined || !isSignedBy(manifestBytes, signature, publicKey)) {
    return 'bad';
  }
  return 'valid';
}

// 多出来的、少了的、内容变了的，各报第一个；路径按字典序挑，同一个目录每次报的是同一个
function firstMismatch(
  listed: readonly string[],
  expected: Readonly<Record<string, string>>,
  hashes: ReadonlyMap<string, string>,
): FilesVerification | undefined {
  const sortedListed = listed.toSorted();
  const extra = sortedListed.find((file) => !Object.hasOwn(expected, file));
  if (extra !== undefined) {
    return tampered(extra, 'extra');
  }
  const present = new Set(listed);
  const expectedFiles = Object.keys(expected).toSorted();
  const missing = expectedFiles.find((file) => !present.has(file));
  if (missing !== undefined) {
    return tampered(missing, 'missing');
  }
  const changed = expectedFiles.find((file) => hashes.get(file) !== expected[file]);
  return changed === undefined ? undefined : tampered(changed, 'changed');
}

/**
 * 核一个解开的插件目录（版本目录、导入时解包的暂存目录）：`plugin.sig` 有就用 `publicKey` 核 `plugin.json` 的原始字节；
 * 产物清单 `files` 里每个文件的 sha256 都要对得上，不许少、不许多，不许有符号链接这类不是普通文件的东西
 * （设计第 10.2 节、第 8.3 节）。加载前（需求 0239）和装、导入时的校验（K2 的第二、三关）都调这一份。
 * 只认文件，不按签名算插件种类、不核 `openatelier.` 开头的身份：那条规则归装的那一步。
 * @throws 目录不在、读不了时（系统错误原样抛出）
 */
export async function verifyPluginFiles(
  directory: string,
  publicKey: string | null,
): Promise<FilesVerification> {
  const files: string[] = [];
  const oddEntry = await listFiles(directory, '', files);
  if (oddEntry !== undefined) {
    return tampered(oddEntry, 'not-a-file');
  }
  if (!files.includes(MANIFEST_FILE)) {
    return tampered(MANIFEST_FILE, 'missing');
  }
  const manifestBytes = await readFile(join(directory, MANIFEST_FILE));
  const manifest = parseManifest(manifestBytes);
  if (manifest === undefined) {
    return problemOf('invalid-manifest', { file: MANIFEST_FILE });
  }
  const signature = signatureStateOf(manifestBytes, await readSignature(directory), publicKey);
  if (signature === 'bad') {
    return problemOf('bad-signature');
  }
  const contentFiles = files.filter((file) => file !== MANIFEST_FILE && file !== SIGNATURE_FILE);
  const present = contentFiles.filter((file) => Object.hasOwn(manifest.files, file));
  const digests = await mapConcurrently(
    present,
    { concurrency: HASH_CONCURRENCY, signal: new AbortController().signal },
    async (file) => [file, await sha256Of(join(directory, file))] as const,
  );
  const mismatch = firstMismatch(contentFiles, manifest.files, new Map(digests));
  return mismatch ?? { ok: true, manifest, signature };
}
