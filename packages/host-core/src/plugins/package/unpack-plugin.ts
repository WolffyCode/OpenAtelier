import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, open, readFile, rm, type FileHandle } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import {
  firstDuplicatePluginFile,
  isPluginFilePath,
  type PluginDiagnosticInfo,
  type ProductManifest,
} from '@openatelier/protocol';
import { systemErrorCodeOf } from '../../fs/fs-errors.ts';
import { MANIFEST_FILE, parseManifest } from '../store/verify-files.ts';
import { openZipHandle, ZipFormatError, type ZipArchive, type ZipEntry } from './zip.ts';

/**
 * 拆一个插件包（需求 0241，设计第 10.4、10.9 节）：在线装、本地导入、打包命令自查都先经这里。包完全可能是外面给的，
 * 所以先把中央目录整个核一遍（路径、种类、重名、大小），全过了才往盘上写；写到一半出错，整个目录删掉，不留半个。
 */

/** 拆好了：拆到的目录和包本身的 sha256（第一关拿它跟条目比）。 */
export interface Unpacked {
  readonly ok: true;
  readonly directory: string;
  readonly sha256: string;
}

/** 拆包拒了：诊断 `bad-package`，`reason` 是哪一种，`file` 是哪个条目（有的话）。 */
export interface Rejected {
  readonly ok: false;
  readonly problem: PluginDiagnosticInfo;
}

/** 拆包拒绝的原因。 */
export type UnpackRejection =
  | 'bad-zip'
  | 'bad-path'
  | 'symlink'
  | 'special-file'
  | 'duplicate'
  | 'too-large'
  | 'too-many-files';

/** 解开后最多这么多字节：防 zip 炸弹；引擎那种带 node_modules 的包约 321.6 MB。 */
export const MAX_UNPACKED_BYTES = 1_073_741_824; // 1 GiB
/** 最多这么多个文件：引擎包约 1.85 万个。 */
export const MAX_UNPACKED_FILES = 50_000;
/** 产物清单（`plugin.json`）最大这么多字节：它带着每个文件的 sha256，引擎包约 1.85 万个文件也只有几 MB；整包拆、只读清单都按它拒。 */
export const MAX_MANIFEST_BYTES = 16_777_216; // 16 MiB

const STAGING_PREFIX = 'unpack-';
const PATH_SEPARATOR = '/';
const BAD_PACKAGE = 'bad-package';
/** 写盘时撞上已有的东西：同名文件、文件当了目录、目录当了文件。 */
const WRITE_CLASH_CODES: ReadonlySet<string> = new Set(['EEXIST', 'ENOTDIR', 'EISDIR']);

class Rejection extends Error {
  readonly reason: UnpackRejection;
  readonly file: string | undefined;

  constructor(reason: UnpackRejection, file?: string) {
    super(reason);
    this.reason = reason;
    this.file = file;
  }
}

function rejected(reason: string, file: string | undefined, detail?: string): Rejected {
  const params: Record<string, string> = { reason };
  if (file !== undefined) {
    params['file'] = file;
  }
  if (detail !== undefined) {
    params['detail'] = detail;
  }
  return { ok: false, problem: { code: BAD_PACKAGE, params } };
}

function ancestorsOf(path: string): string[] {
  const segments = path.split(PATH_SEPARATOR);
  return segments.slice(0, -1).map((_, index) => segments.slice(0, index + 1).join(PATH_SEPARATOR));
}

function checkEntryKind(entry: ZipEntry): void {
  if (entry.kind === 'symlink') {
    throw new Rejection('symlink', entry.path);
  }
  if (entry.kind === 'other') {
    throw new Rejection('special-file', entry.path);
  }
}

function checkManifestSize(entry: ZipEntry): void {
  if (entry.path === MANIFEST_FILE && entry.size > MAX_MANIFEST_BYTES) {
    throw new Rejection('too-large', entry.path);
  }
}

function directoryPathOf(entry: ZipEntry): string {
  return entry.path.endsWith(PATH_SEPARATOR) ? entry.path.slice(0, -1) : entry.path;
}

/**
 * 核整个中央目录，回要写的文件（目录条目只核不写，按文件路径建目录）。重名用 protocol 的 `firstDuplicatePluginFile`
 * （按 NFC 加不分大小写比）；文件路径连同它们的上级目录一起比，一个文件又被当成别的文件的目录（`a` 和 `a/b`）写盘时才会
 * 撞上，在这里先拦。只差大小写的两个目录（`A/x`、`a/y`）也算重名：在 APFS 上是同一个目录，我们打的包不会这样。
 */
function filesToWrite(entries: readonly ZipEntry[]): ZipEntry[] {
  const files: ZipEntry[] = [];
  let totalBytes = 0;
  for (const entry of entries) {
    checkEntryKind(entry);
    const path = entry.kind === 'directory' ? directoryPathOf(entry) : entry.path;
    if (!isPluginFilePath(path)) {
      throw new Rejection('bad-path', entry.path);
    }
    if (entry.kind === 'file') {
      checkManifestSize(entry);
      totalBytes += entry.size;
      files.push(entry);
    }
  }
  const filePaths = files.map((file) => file.path);
  const directories = new Set(filePaths.flatMap(ancestorsOf));
  const duplicate = firstDuplicatePluginFile([...filePaths, ...directories]);
  if (duplicate !== undefined) {
    throw new Rejection('duplicate', duplicate);
  }
  if (files.length > MAX_UNPACKED_FILES) {
    throw new Rejection('too-many-files');
  }
  if (totalBytes > MAX_UNPACKED_BYTES) {
    throw new Rejection('too-large');
  }
  return files;
}

async function writeFiles(
  archive: ZipArchive,
  files: readonly ZipEntry[],
  directory: string,
): Promise<void> {
  for (const entry of files) {
    const target = join(directory, ...entry.path.split(PATH_SEPARATOR));
    try {
      await mkdir(dirname(target), { recursive: true });
      // wx 才是最后那道真检查：中央目录按 NFC 加小写比过重名，APFS 的大小写折叠更宽（ſ 和 s、ς 和 σ），
      // 到这里还撞上的也是重名
      await archive.extract(entry, target);
    } catch (error) {
      if (WRITE_CLASH_CODES.has(String(systemErrorCodeOf(error)))) {
        throw new Rejection('duplicate', entry.path);
      }
      throw error;
    }
  }
}

async function extract(archive: ZipArchive, stagingRoot: string): Promise<string> {
  const files = filesToWrite(archive.entries);
  await mkdir(stagingRoot, { recursive: true });
  const directory = await mkdtemp(join(stagingRoot, STAGING_PREFIX));
  try {
    await writeFiles(archive, files, directory);
    return directory;
  } catch (error) {
    // 拆到一半的目录是我们自己刚建的暂存目录，不是用户的东西，直接删
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}

/**
 * 包本身的 sha256 跟要的对不对得上：在线装拆包前（`expectedSha256`）和核包第一关都用这一份，回的诊断一样。
 */
export function packageHashProblem(
  actual: string,
  expected: string,
): PluginDiagnosticInfo | undefined {
  return actual === expected
    ? undefined
    : { code: 'package-mismatch', params: { field: 'sha256' } };
}

async function sha256OfHandle(file: FileHandle): Promise<string> {
  const hash = createHash('sha256');
  await pipeline(file.createReadStream({ start: 0, autoClose: false }), hash);
  return hash.digest('hex');
}

async function extractArchive(file: FileHandle, stagingRoot: string): Promise<string | Rejected> {
  let archive: ZipArchive;
  try {
    archive = await openZipHandle(file);
  } catch (error) {
    if (error instanceof ZipFormatError) {
      return rejected('bad-zip', error.entry, error.reason);
    }
    throw error;
  }
  try {
    return await extract(archive, stagingRoot);
  } catch (error) {
    if (error instanceof Rejection) {
      return rejected(error.reason, error.file);
    }
    if (error instanceof ZipFormatError) {
      return rejected('bad-zip', error.entry, error.reason);
    }
    throw error;
  }
}

/**
 * 把插件包 `zip` 拆到 `stagingRoot/unpack-<随机>/`（0238「设计」第 8 条）。给了 `expectedSha256`（在线装：总清单条目里签过名的
 * 那个，一定要给）就先算整包的 sha256 比对，对不上直接拒（`package-mismatch`），自己写的 zip 解析器只碰对得上的包。
 * 拒：不是 zip、加密、不认的压缩方式、CRC 或长度对不上、条目越出文件；绝对路径、`..`、反斜杠、控制字符、不是 NFC；符号链接、
 * 目录和普通文件以外的东西；重名（按 NFC 加小写比，写盘时撞上的也算）；解开后超过 {@link MAX_UNPACKED_BYTES} 或
 * {@link MAX_UNPACKED_FILES}。拒了不留目录。算哈希和解析用同一个句柄。只拆不核：文件表、签名、身份归 `verifyPluginPackage`。
 * @throws 读不了包、写不了暂存目录时（系统错误原样抛出）
 */
export async function unpackPluginPackage(
  zip: string,
  stagingRoot: string,
  options: { readonly expectedSha256?: string } = {},
): Promise<Unpacked | Rejected> {
  const file = await open(zip, 'r');
  try {
    const sha256 = await sha256OfHandle(file);
    const mismatch =
      options.expectedSha256 === undefined
        ? undefined
        : packageHashProblem(sha256, options.expectedSha256);
    if (mismatch !== undefined) {
      return { ok: false, problem: mismatch };
    }
    const directory = await extractArchive(file, stagingRoot);
    return typeof directory === 'string' ? { ok: true, directory, sha256 } : directory;
  } finally {
    await file.close();
  }
}

// 只解一个条目：解到暂存目录下新建的临时目录里，读完连目录一起删（暂存是软件自己的东西，直接删）
async function readEntry(
  archive: ZipArchive,
  entry: ZipEntry,
  stagingRoot: string,
): Promise<Buffer> {
  await mkdir(stagingRoot, { recursive: true });
  const directory = await mkdtemp(join(stagingRoot, STAGING_PREFIX));
  try {
    const target = join(directory, 'entry');
    await archive.extract(entry, target);
    return await readFile(target);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function manifestIn(
  file: FileHandle,
  stagingRoot: string,
): Promise<{ readonly ok: true; readonly manifest: ProductManifest } | Rejected> {
  let archive: ZipArchive;
  try {
    archive = await openZipHandle(file);
  } catch (error) {
    if (error instanceof ZipFormatError) {
      return rejected('bad-zip', error.entry, error.reason);
    }
    throw error;
  }
  // 只认普通文件、不超过清单的上限：跟整包拆解同样几道关（一审 S2）
  const entry = archive.entries.find(({ path }) => path === MANIFEST_FILE);
  if (entry?.kind !== 'file') {
    return rejected('bad-manifest', MANIFEST_FILE);
  }
  if (entry.size > MAX_MANIFEST_BYTES) {
    return rejected('too-large', MANIFEST_FILE);
  }
  try {
    const manifest = parseManifest(await readEntry(archive, entry, stagingRoot));
    return manifest === undefined
      ? rejected('bad-manifest', MANIFEST_FILE)
      : { ok: true, manifest };
  } catch (error) {
    if (error instanceof ZipFormatError) {
      return rejected('bad-zip', error.entry, error.reason);
    }
    throw error;
  }
}

/**
 * 只读插件包里的产物清单、不拆整包（算安装包带的种子担哪些角色，需求 0279）：先算整包的 sha256 跟 `expectedSha256` 比，对不上回
 * `package-mismatch`；再只把 `plugin.json` 解到 `stagingRoot` 下的临时目录、读完删掉。只读不核：签名、文件表、身份照旧归装的那一步，
 * 读到的清单不拿来装。没有 `plugin.json`、它不是普通文件、读不懂回 `bad-package`（`reason` 是 `bad-manifest`），超过产物清单的
 * 上限 `reason` 是 `too-large`。
 * @throws 读不了包、写不了暂存目录时（系统错误原样抛出）
 */
export async function readPackageManifest(
  zip: string,
  stagingRoot: string,
  expectedSha256: string,
): Promise<{ readonly ok: true; readonly manifest: ProductManifest } | Rejected> {
  const file = await open(zip, 'r');
  try {
    const mismatch = packageHashProblem(await sha256OfHandle(file), expectedSha256);
    if (mismatch !== undefined) {
      return { ok: false, problem: mismatch };
    }
    return await manifestIn(file, stagingRoot);
  } finally {
    await file.close();
  }
}
