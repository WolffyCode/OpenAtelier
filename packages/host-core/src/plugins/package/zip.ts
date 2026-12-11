import { open, type FileHandle } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { crc32, createInflateRaw, deflateRawSync } from 'node:zlib';

/**
 * 插件包用的 zip（需求 0241）：只读写「存储」和「deflate」两种，文件名一律 UTF-8。不用 macOS 的 `ditto`（插件包要在 Linux
 * 的 CI 上打，还要认出并拒绝符号链接），也不加 zip 库：要拒符号链接得读中央目录里每个条目的外部属性，要按条目流式解开，
 * 现成的库都得另读一遍，读写就一起写在这里。不认 zip64、分卷、加密。
 */

/** zip 格式不对、用了不认的特性：`reason` 是哪一种，`entry` 是哪个条目（有的话）。 */
export class ZipFormatError extends Error {
  readonly reason: string;
  readonly entry: string | undefined;

  constructor(reason: string, entry?: string) {
    super(entry === undefined ? `zip 读不了：${reason}` : `zip 读不了：${reason}（${entry}）`);
    this.reason = reason;
    this.entry = entry;
  }
}

/** 中央目录里一个条目是什么：普通文件、目录、符号链接，还是别的（设备、管道……）。 */
type ZipEntryKind = 'file' | 'directory' | 'symlink' | 'other';

/** 中央目录里的一个条目。 */
export interface ZipEntry {
  readonly path: string;
  readonly kind: ZipEntryKind;
  /** 解开后的字节数（中央目录里写的）。 */
  readonly size: number;
  readonly compressedSize: number;
  readonly method: number;
  readonly crc: number;
  readonly localHeaderOffset: number;
}

/** 要打进 zip 的一个文件：包里的路径和内容。 */
export interface ZipSource {
  readonly path: string;
  readonly bytes: Uint8Array;
}

const SIGNATURE = { local: 0x04_03_4b_50, central: 0x02_01_4b_50, end: 0x06_05_4b_50 } as const;
const METHOD = { store: 0, deflate: 8 } as const;
const FLAG = { encrypted: 0x1, utf8: 0x8_00 } as const;
const HEADER_SIZE = { local: 30, central: 46, end: 22 } as const;
/** 本地头、中央目录条目、中央目录结尾记录里各字段的偏移（APPNOTE 4.3.7、4.3.12、4.3.16）。 */
const LOCAL = {
  signature: 0,
  versionNeeded: 4,
  flags: 6,
  method: 8,
  time: 10,
  date: 12,
  crc: 14,
  compressedSize: 18,
  size: 22,
  nameLength: 26,
  extraLength: 28,
} as const;
const CENTRAL = {
  signature: 0,
  madeBy: 4,
  versionNeeded: 6,
  flags: 8,
  method: 10,
  time: 12,
  date: 14,
  crc: 16,
  compressedSize: 20,
  size: 24,
  nameLength: 28,
  extraLength: 30,
  commentLength: 32,
  externalAttributes: 38,
  localHeaderOffset: 42,
} as const;
const END = {
  signature: 0,
  disk: 4,
  entriesOnDisk: 8,
  entryCount: 10,
  centralSize: 12,
  centralOffset: 16,
} as const;
/** 版本 2.0 的「需要的版本」；「做的系统」写 Unix（3），外部属性高 16 位是 Unix 的 mode。 */
const VERSION = { needed: 20, madeByUnix: 0x03_14 } as const;
const UNIX_HOST = 3;
const HOST_SHIFT = 8;
const MODE_SHIFT = 16;
const MODE_TYPE_MASK = 0o170_000;
const MODE_TYPE = { file: 0o100_000, directory: 0o040_000, symlink: 0o120_000 } as const;
const FILE_MODE = 0o100_644;
const DOS_DIRECTORY_ATTRIBUTE = 0x10;
/** 时间一律写 1980-01-02 00:00（DOS 日期最早只到 1980 年；写 1 月 1 日的话换成别的时区会掉到 1979 年）。 */
const DOS_DATE = { year: 0, month: 1, day: 2 } as const;
const DOS_YEAR_SHIFT = 9;
const DOS_MONTH_SHIFT = 5;
const DOS_TIME = 0;
/** 中央目录结尾记录后面最多跟这么长的注释，往回找结尾记录只找这么远。 */
const MAX_COMMENT_LENGTH = 0xff_ff;
/** zip64 的条目数、长度、偏移写成这些「看 zip64 记录」的记号。 */
const ZIP64_MARKER = { count: 0xff_ff, size: 0xff_ff_ff_ff } as const;
const DIRECTORY_SUFFIX = '/';
const ASCII_LIMIT = 0x80;
/** zlib 报错的 code 都以它开头（Z_DATA_ERROR、Z_BUF_ERROR……）。 */
const ZLIB_ERROR_PREFIX = 'Z_';

function dosDate(): number {
  return (DOS_DATE.year << DOS_YEAR_SHIFT) | (DOS_DATE.month << DOS_MONTH_SHIFT) | DOS_DATE.day;
}

// 压缩了反而更大（已经压缩过的图片这类）就存原样
function compress(bytes: Uint8Array): { method: number; data: Uint8Array } {
  const deflated = deflateRawSync(bytes);
  if (deflated.length < bytes.length) {
    return { method: METHOD.deflate, data: deflated };
  }
  return { method: METHOD.store, data: bytes };
}

interface WrittenEntry {
  readonly name: Buffer;
  readonly method: number;
  readonly crc: number;
  readonly compressedSize: number;
  readonly size: number;
  readonly offset: number;
}

function localHeader(entry: WrittenEntry): Buffer {
  const header = Buffer.alloc(HEADER_SIZE.local);
  header.writeUInt32LE(SIGNATURE.local, LOCAL.signature);
  header.writeUInt16LE(VERSION.needed, LOCAL.versionNeeded);
  header.writeUInt16LE(FLAG.utf8, LOCAL.flags);
  header.writeUInt16LE(entry.method, LOCAL.method);
  header.writeUInt16LE(DOS_TIME, LOCAL.time);
  header.writeUInt16LE(dosDate(), LOCAL.date);
  header.writeUInt32LE(entry.crc, LOCAL.crc);
  header.writeUInt32LE(entry.compressedSize, LOCAL.compressedSize);
  header.writeUInt32LE(entry.size, LOCAL.size);
  header.writeUInt16LE(entry.name.length, LOCAL.nameLength);
  return Buffer.concat([header, entry.name]);
}

function centralHeader(entry: WrittenEntry): Buffer {
  const header = Buffer.alloc(HEADER_SIZE.central);
  header.writeUInt32LE(SIGNATURE.central, CENTRAL.signature);
  header.writeUInt16LE(VERSION.madeByUnix, CENTRAL.madeBy);
  header.writeUInt16LE(VERSION.needed, CENTRAL.versionNeeded);
  header.writeUInt16LE(FLAG.utf8, CENTRAL.flags);
  header.writeUInt16LE(entry.method, CENTRAL.method);
  header.writeUInt16LE(DOS_TIME, CENTRAL.time);
  header.writeUInt16LE(dosDate(), CENTRAL.date);
  header.writeUInt32LE(entry.crc, CENTRAL.crc);
  header.writeUInt32LE(entry.compressedSize, CENTRAL.compressedSize);
  header.writeUInt32LE(entry.size, CENTRAL.size);
  header.writeUInt16LE(entry.name.length, CENTRAL.nameLength);
  header.writeUInt32LE((FILE_MODE << MODE_SHIFT) >>> 0, CENTRAL.externalAttributes);
  header.writeUInt32LE(entry.offset, CENTRAL.localHeaderOffset);
  return Buffer.concat([header, entry.name]);
}

function endRecord(entryCount: number, centralSize: number, centralOffset: number): Buffer {
  const record = Buffer.alloc(HEADER_SIZE.end);
  record.writeUInt32LE(SIGNATURE.end, END.signature);
  record.writeUInt16LE(entryCount, END.entriesOnDisk);
  record.writeUInt16LE(entryCount, END.entryCount);
  record.writeUInt32LE(centralSize, END.centralSize);
  record.writeUInt32LE(centralOffset, END.centralOffset);
  return record;
}

/**
 * 把文件打成一个 zip 写到 `destination`：按路径排好，时间一律 1980-01-02，同样的文件打出来字节一样。只放文件，不放目录条目
 * （解开时按路径建目录）。
 * @throws 写不了 `destination` 时（系统错误原样抛出）；条目数或大小超出不用 zip64 能写的范围时
 */
export async function writeZip(destination: string, sources: readonly ZipSource[]): Promise<void> {
  if (sources.length >= ZIP64_MARKER.count) {
    throw new Error(`zip 里最多 ${String(ZIP64_MARKER.count - 1)} 个文件`);
  }
  const sorted = sources.toSorted((left, right) => (left.path < right.path ? -1 : 1));
  const file = await open(destination, 'w');
  try {
    const written: WrittenEntry[] = [];
    let offset = 0;
    for (const source of sorted) {
      const { method, data } = compress(source.bytes);
      const entry: WrittenEntry = {
        name: Buffer.from(source.path, 'utf8'),
        method,
        crc: crc32(source.bytes),
        compressedSize: data.length,
        size: source.bytes.length,
        offset,
      };
      const header = localHeader(entry);
      await file.write(header);
      await file.write(data);
      offset += header.length + data.length;
      if (offset >= ZIP64_MARKER.size) {
        throw new Error('zip 超过 4 GiB，插件包不用 zip64');
      }
      written.push(entry);
    }
    const central = Buffer.concat(written.map(centralHeader));
    await file.write(central);
    await file.write(endRecord(written.length, central.length, offset));
  } finally {
    await file.close();
  }
}

/** 打开着的一个 zip：中央目录里的条目，按条目读出解开后的内容。用完要 `close`。 */
export interface ZipArchive {
  readonly entries: readonly ZipEntry[];
  /** 把一个条目流式解到 `target`（文件必须还不存在）；解出来的长度、CRC 对不上就失败，超过写的长度立刻停。 */
  extract(entry: ZipEntry, target: string): Promise<void>;
  close(): Promise<void>;
}

async function readAt(file: FileHandle, position: number, length: number): Promise<Buffer> {
  const buffer = Buffer.alloc(length);
  const { bytesRead } = await file.read(buffer, 0, length, position);
  if (bytesRead !== length) {
    throw new ZipFormatError('条目越出了文件');
  }
  return buffer;
}

interface EndOfCentralDirectory {
  readonly entryCount: number;
  readonly centralSize: number;
  readonly centralOffset: number;
}

async function readEnd(file: FileHandle, fileSize: number): Promise<EndOfCentralDirectory> {
  const tailLength = Math.min(fileSize, HEADER_SIZE.end + MAX_COMMENT_LENGTH);
  const tail = await readAt(file, fileSize - tailLength, tailLength);
  for (let start = tailLength - HEADER_SIZE.end; start >= 0; start -= 1) {
    if (tail.readUInt32LE(start) !== SIGNATURE.end) {
      continue;
    }
    const record = {
      disk: tail.readUInt16LE(start + END.disk),
      entryCount: tail.readUInt16LE(start + END.entryCount),
      centralSize: tail.readUInt32LE(start + END.centralSize),
      centralOffset: tail.readUInt32LE(start + END.centralOffset),
    };
    const isZip64 =
      record.entryCount === ZIP64_MARKER.count || record.centralOffset === ZIP64_MARKER.size;
    if (record.disk !== 0 || isZip64) {
      throw new ZipFormatError('不认分卷和 zip64');
    }
    if (record.centralOffset + record.centralSize > fileSize - tailLength + start) {
      throw new ZipFormatError('中央目录越出了文件');
    }
    return record;
  }
  throw new ZipFormatError('不是 zip：找不到中央目录');
}

function decodeName(bytes: Buffer, flags: number): string {
  if ((flags & FLAG.utf8) !== 0) {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch (error) {
      // 标了 UTF-8 却不是合法的 UTF-8：外来包的格式问题，不是本机出错
      throw new ZipFormatError(`文件名不是合法的 UTF-8：${String(error)}`);
    }
  }
  // 没标 UTF-8 的名字按规范是 CP437，各家解法不一；只认纯 ASCII
  if (bytes.some((byte) => byte >= ASCII_LIMIT)) {
    throw new ZipFormatError('文件名不是 UTF-8');
  }
  return bytes.toString('latin1');
}

function kindOf(path: string, madeBy: number, externalAttributes: number): ZipEntryKind {
  const mode = externalAttributes >>> MODE_SHIFT;
  const type = mode & MODE_TYPE_MASK;
  // 类型位是 0（只写了权限位，Python 的 zipfile.writestr 就这么写）按普通文件算，跟 unzip 一样
  if (madeBy >>> HOST_SHIFT === UNIX_HOST && type !== 0) {
    if (type === MODE_TYPE.file) {
      return 'file';
    }
    if (type === MODE_TYPE.directory) {
      return 'directory';
    }
    return type === MODE_TYPE.symlink ? 'symlink' : 'other';
  }
  const isDirectory =
    path.endsWith(DIRECTORY_SUFFIX) || (externalAttributes & DOS_DIRECTORY_ATTRIBUTE) !== 0;
  return isDirectory ? 'directory' : 'file';
}

function parseCentralEntry(central: Buffer, start: number): { entry: ZipEntry; next: number } {
  if (start + HEADER_SIZE.central > central.length) {
    throw new ZipFormatError('中央目录截断了');
  }
  if (central.readUInt32LE(start + CENTRAL.signature) !== SIGNATURE.central) {
    throw new ZipFormatError('中央目录的条目不对');
  }
  const flags = central.readUInt16LE(start + CENTRAL.flags);
  const nameLength = central.readUInt16LE(start + CENTRAL.nameLength);
  const extraLength = central.readUInt16LE(start + CENTRAL.extraLength);
  const commentLength = central.readUInt16LE(start + CENTRAL.commentLength);
  const nameStart = start + HEADER_SIZE.central;
  const next = nameStart + nameLength + extraLength + commentLength;
  if (next > central.length) {
    throw new ZipFormatError('中央目录截断了');
  }
  const path = decodeName(central.subarray(nameStart, nameStart + nameLength), flags);
  if ((flags & FLAG.encrypted) !== 0) {
    throw new ZipFormatError('不认加密的条目', path);
  }
  const entry: ZipEntry = {
    path,
    kind: kindOf(
      path,
      central.readUInt16LE(start + CENTRAL.madeBy),
      central.readUInt32LE(start + CENTRAL.externalAttributes),
    ),
    method: central.readUInt16LE(start + CENTRAL.method),
    crc: central.readUInt32LE(start + CENTRAL.crc),
    compressedSize: central.readUInt32LE(start + CENTRAL.compressedSize),
    size: central.readUInt32LE(start + CENTRAL.size),
    localHeaderOffset: central.readUInt32LE(start + CENTRAL.localHeaderOffset),
  };
  return { entry, next };
}

function parseCentralDirectory(central: Buffer, entryCount: number): ZipEntry[] {
  const entries: ZipEntry[] = [];
  let position = 0;
  for (let index = 0; index < entryCount; index += 1) {
    const { entry, next } = parseCentralEntry(central, position);
    entries.push(entry);
    position = next;
  }
  return entries;
}

async function dataStartOf(
  file: FileHandle,
  centralOffset: number,
  entry: ZipEntry,
): Promise<number> {
  const header = await readAt(file, entry.localHeaderOffset, HEADER_SIZE.local);
  if (header.readUInt32LE(LOCAL.signature) !== SIGNATURE.local) {
    throw new ZipFormatError('条目的本地头不对', entry.path);
  }
  const dataStart =
    entry.localHeaderOffset +
    HEADER_SIZE.local +
    header.readUInt16LE(LOCAL.nameLength) +
    header.readUInt16LE(LOCAL.extraLength);
  if (dataStart + entry.compressedSize > centralOffset) {
    throw new ZipFormatError('条目越出了数据区', entry.path);
  }
  return dataStart;
}

function decompressorOf(entry: ZipEntry): Transform[] {
  if (entry.method === METHOD.store) {
    return [];
  }
  if (entry.method !== METHOD.deflate) {
    throw new ZipFormatError(`不认的压缩方式 ${String(entry.method)}`, entry.path);
  }
  return [createInflateRaw()];
}

// 边写边数字节、算 CRC：超过写的长度立刻停（压缩炸弹解不开），写完核长度和 CRC
function checkerOf(entry: ZipEntry): Transform {
  let length = 0;
  let checksum = 0;
  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      length += chunk.length;
      if (length > entry.size) {
        callback(new ZipFormatError('解出来比写的长', entry.path));
        return;
      }
      checksum = crc32(chunk, checksum);
      callback(null, chunk);
    },
    flush(callback) {
      const isIntact = length === entry.size && checksum === entry.crc;
      callback(isIntact ? null : new ZipFormatError('长度或 CRC 对不上', entry.path));
    },
  });
}

function isZlibError(error: unknown): boolean {
  const code: unknown = error instanceof Error ? Reflect.get(error, 'code') : undefined;
  return typeof code === 'string' && code.startsWith(ZLIB_ERROR_PREFIX);
}

async function extractEntry(input: {
  readonly file: FileHandle;
  readonly centralOffset: number;
  readonly entry: ZipEntry;
  readonly target: string;
}): Promise<void> {
  const { file, entry } = input;
  const dataStart = await dataStartOf(file, input.centralOffset, entry);
  const stages = decompressorOf(entry);
  const source =
    entry.compressedSize === 0
      ? Readable.from([])
      : file.createReadStream({
          start: dataStart,
          end: dataStart + entry.compressedSize - 1,
          autoClose: false,
        });
  try {
    await pipeline([
      source,
      ...stages,
      checkerOf(entry),
      createWriteStream(input.target, { flags: 'wx' }),
    ]);
  } catch (error) {
    if (isZlibError(error)) {
      throw new ZipFormatError(`解压失败：${String(error)}`, entry.path);
    }
    throw error;
  }
}

/**
 * 从一个已经打开的文件读出中央目录。条目按需 `extract`，流式解到盘上，不整个读进内存。句柄由调用方开、由 `close` 关。
 * @throws {@link ZipFormatError} 不是 zip、用了不认的特性、中央目录坏了；读不了文件时系统错误原样抛出
 */
export async function openZipHandle(file: FileHandle): Promise<ZipArchive> {
  const { size } = await file.stat();
  const end = await readEnd(file, size);
  const central = await readAt(file, end.centralOffset, end.centralSize);
  const entries = parseCentralDirectory(central, end.entryCount);
  return {
    entries,
    extract: (entry, target) =>
      extractEntry({ file, centralOffset: end.centralOffset, entry, target }),
    close: () => file.close(),
  };
}

/**
 * 打开一个 zip 文件，见 {@link openZipHandle}。
 * @throws {@link ZipFormatError} 不是 zip、用了不认的特性、中央目录坏了；打不开文件时系统错误原样抛出
 */
export async function openZip(path: string): Promise<ZipArchive> {
  const file = await open(path, 'r');
  try {
    return await openZipHandle(file);
  } catch (error) {
    await file.close();
    throw error;
  }
}
