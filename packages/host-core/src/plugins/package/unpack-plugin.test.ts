import { createHash } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';
import { afterEach, describe, expect, test } from 'vitest';
import {
  MAX_MANIFEST_BYTES,
  MAX_UNPACKED_BYTES,
  MAX_UNPACKED_FILES,
  readPackageManifest,
  unpackPluginPackage,
} from './unpack-plugin.ts';
import { writeZip } from './zip.ts';

const METHOD_STORE = 0;
const METHOD_DEFLATE = 8;
const UNKNOWN_METHOD = 99;
const FLAG_ENCRYPTED = 0x1;
const FLAG_UTF8 = 0x8_00;
const MADE_BY_UNIX = 0x03_14;
const MODE_SHIFT = 16;
const SYMLINK_MODE = 0o120_777;
const FIFO_MODE = 0o010_644;
const FILE_MODE = 0o100_644;
const BOMB_BYTES = 1_000_000;
const LYING_SIZE = 10;
const BAD_CRC = 0x12_34_56_78;
const HIGH_BYTE = 0xe9;
const LOCAL_HEADER_SIZE = 30;
const CENTRAL_HEADER_SIZE = 46;
const END_RECORD_SIZE = 22;
const UNPACK_PREFIX = 'unpack-';

/** 手搭一个 zip 条目：各字段都能写成不合规的样子，用来造坏包。 */
interface RawEntry {
  readonly name: string | Buffer;
  readonly data?: Buffer;
  readonly method?: number;
  readonly size?: number;
  readonly crc?: number;
  readonly flags?: number;
  readonly mode?: number;
}

function rawFields(entry: RawEntry) {
  const data = entry.data ?? Buffer.from('x');
  return {
    name: typeof entry.name === 'string' ? Buffer.from(entry.name) : entry.name,
    data,
    method: entry.method ?? METHOD_STORE,
    size: entry.size ?? data.length,
    crc: entry.crc ?? crc32(data),
    flags: entry.flags ?? FLAG_UTF8,
    mode: entry.mode ?? FILE_MODE,
  };
}

function rawLocal(fields: ReturnType<typeof rawFields>): Buffer {
  const header = Buffer.alloc(LOCAL_HEADER_SIZE);
  header.writeUInt32LE(0x04_03_4b_50, 0);
  header.writeUInt16LE(20, 4);
  header.writeUInt16LE(fields.flags, 6);
  header.writeUInt16LE(fields.method, 8);
  header.writeUInt32LE(fields.crc, 14);
  header.writeUInt32LE(fields.data.length, 18);
  header.writeUInt32LE(fields.size, 22);
  header.writeUInt16LE(fields.name.length, 26);
  return Buffer.concat([header, fields.name, fields.data]);
}

function rawCentral(fields: ReturnType<typeof rawFields>, offset: number): Buffer {
  const header = Buffer.alloc(CENTRAL_HEADER_SIZE);
  header.writeUInt32LE(0x02_01_4b_50, 0);
  header.writeUInt16LE(MADE_BY_UNIX, 4);
  header.writeUInt16LE(20, 6);
  header.writeUInt16LE(fields.flags, 8);
  header.writeUInt16LE(fields.method, 10);
  header.writeUInt32LE(fields.crc, 16);
  header.writeUInt32LE(fields.data.length, 20);
  header.writeUInt32LE(fields.size, 24);
  header.writeUInt16LE(fields.name.length, 28);
  header.writeUInt32LE((fields.mode << MODE_SHIFT) >>> 0, 38);
  header.writeUInt32LE(offset, 42);
  return Buffer.concat([header, fields.name]);
}

function rawZip(entries: readonly RawEntry[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const fields = rawFields(entry);
    const local = rawLocal(fields);
    centrals.push(rawCentral(fields, offset));
    locals.push(local);
    offset += local.length;
  }
  const central = Buffer.concat(centrals);
  const end = Buffer.alloc(END_RECORD_SIZE);
  end.writeUInt32LE(0x06_05_4b_50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, central, end]);
}

const directories: string[] = [];

afterEach(async () => {
  for (const directory of directories.splice(0)) {
    await rm(directory, { recursive: true, force: true });
  }
});

async function scratch(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), '插件 拆包-'));
  directories.push(directory);
  return directory;
}

/** 把手搭的包拆到 `staging 目录`，回结果和拆完以后暂存目录里还剩几个 unpack-*。 */
async function unpackRaw(bytes: Buffer) {
  const directory = await scratch();
  const file = join(directory, '坏 包.oaplugin');
  await writeFile(file, bytes);
  const staging = join(directory, '暂存 目录');
  const result = await unpackPluginPackage(file, staging);
  const leftovers = await readdir(staging).catch(() => []);
  return { result, leftovers: leftovers.filter((name) => name.startsWith(UNPACK_PREFIX)) };
}

/** 拆一个手搭的坏包：回拒的诊断码、原因和暂存目录里剩下的 unpack-*（应该一个不剩）。 */
async function rejectionOf(entries: readonly RawEntry[]) {
  const { result, leftovers } = await unpackRaw(rawZip(entries));
  const params = result.ok ? undefined : result.problem.params;
  return { code: result.ok ? 'ok' : result.problem.code, reason: params?.['reason'], leftovers };
}

describe('拆插件包（需求 0241）', () => {
  test('拆到暂存目录下的 unpack-*，文件和目录都在，回包本身的 sha256；路径带中文和空格', async () => {
    const directory = await scratch();
    const file = join(directory, '我的 插件.oaplugin');
    await writeZip(file, [
      { path: 'plugin.json', bytes: Buffer.from('{}') },
      { path: 'assets/图 标.svg', bytes: Buffer.from('<svg/>') },
    ]);
    const staging = join(directory, '暂存 目录');
    const result = await unpackPluginPackage(file, staging);
    if (!result.ok) {
      throw new Error(JSON.stringify(result.problem));
    }
    expect(result.directory.startsWith(join(staging, UNPACK_PREFIX))).toBe(true);
    expect(await readFile(join(result.directory, 'assets', '图 标.svg'), 'utf8')).toBe('<svg/>');
    const expectedHash = createHash('sha256')
      .update(await readFile(file))
      .digest('hex');
    expect(result.sha256).toBe(expectedHash);
  });

  test('只写了权限位、类型位是 0 的 Unix 条目（Python zipfile 的写法）：当普通文件', async () => {
    const { result } = await unpackRaw(rawZip([{ name: 'a.js', mode: 0o600 }]));
    expect(result.ok).toBe(true);
  });

  test('给了 expectedSha256 对不上：不解析 zip，直接回跟核包第一关一样的诊断', async () => {
    const directory = await scratch();
    const file = join(directory, '不是 zip.oaplugin');
    await writeFile(file, '根本不是 zip');
    const result = await unpackPluginPackage(file, join(directory, '暂存'), {
      expectedSha256: 'f'.repeat(64),
    });
    expect(result).toEqual({
      ok: false,
      problem: { code: 'package-mismatch', params: { field: 'sha256' } },
    });
  });

  test('给了 expectedSha256 对得上：照常拆', async () => {
    const directory = await scratch();
    const file = join(directory, 'a.oaplugin');
    await writeZip(file, [{ path: 'page.js', bytes: Buffer.from('x') }]);
    const expectedSha256 = createHash('sha256')
      .update(await readFile(file))
      .digest('hex');
    const result = await unpackPluginPackage(file, join(directory, '暂存'), { expectedSha256 });
    expect(result).toMatchObject({ ok: true, sha256: expectedSha256 });
  });

  test('目录条目照收，不写出空的多余东西', async () => {
    const { result } = await unpackRaw(
      rawZip([
        { name: 'assets/', data: Buffer.alloc(0), mode: 0o040_755 },
        { name: 'assets/a.js' },
      ]),
    );
    expect(result.ok).toBe(true);
  });

  describe('拒的每一种，拒了不留目录', () => {
    test.each([
      ['绝对路径', '/etc/passwd'],
      ['.. 跑出包外', '../evil.js'],
      ['中间的 .. 跑出包外', 'assets/../../evil.js'],
      ['反斜杠', 'assets\\evil.js'],
      ['控制字符', 'a\u0001b.js'],
      ['不是 NFC', 'café.js'],
      ['空段', 'assets//a.js'],
    ])('路径穿越和不合规的路径：%s', async (_label, name) => {
      expect(await rejectionOf([{ name }])).toEqual({
        code: 'bad-package',
        reason: 'bad-path',
        leftovers: [],
      });
    });

    test('符号链接', async () => {
      expect(
        await rejectionOf([{ name: 'link', data: Buffer.from('/etc/passwd'), mode: SYMLINK_MODE }]),
      ).toEqual({ code: 'bad-package', reason: 'symlink', leftovers: [] });
    });

    test('普通文件和目录以外的东西（管道）', async () => {
      expect(await rejectionOf([{ name: 'pipe', mode: FIFO_MODE }])).toEqual({
        code: 'bad-package',
        reason: 'special-file',
        leftovers: [],
      });
    });

    test.each([
      ['同名', 'page.js', 'page.js'],
      ['只差大小写（APFS 上是同一个文件）', 'Page.js', 'page.js'],
      ['一个是文件，又被当成别的文件的目录', 'assets', 'assets/a.js'],
      ['只差大小写的两个目录（APFS 上是同一个目录）', 'A/x.js', 'a/y.js'],
      ['带重音的字母只差大小写（两个都是 NFC）', 'café.js', 'CAFÉ.js'],
    ])('重名：%s', async (_label, first, second) => {
      expect(await rejectionOf([{ name: first }, { name: second }])).toEqual({
        code: 'bad-package',
        reason: 'duplicate',
        leftovers: [],
      });
    });

    test('解开后的总大小超过上限：中央目录写的长度一算就拒，不往盘上写', async () => {
      expect(await rejectionOf([{ name: 'huge.bin', size: MAX_UNPACKED_BYTES + 1 }])).toEqual({
        code: 'bad-package',
        reason: 'too-large',
        leftovers: [],
      });
    });

    test('产物清单写的长度超过清单的上限（需求 0279 一审 S2）：一算就拒', async () => {
      expect(await rejectionOf([{ name: 'plugin.json', size: MAX_MANIFEST_BYTES + 1 }])).toEqual({
        code: 'bad-package',
        reason: 'too-large',
        leftovers: [],
      });
    });

    test('文件数超过上限', async () => {
      const entries = Array.from({ length: MAX_UNPACKED_FILES + 1 }, (_, index) => ({
        name: `f/${String(index)}`,
      }));
      expect(await rejectionOf(entries)).toEqual({
        code: 'bad-package',
        reason: 'too-many-files',
        leftovers: [],
      });
    });

    test('压缩炸弹：写的长度比解出来的小，解到写的长度多一个字节就停、拒', async () => {
      const data = deflateRawSync(Buffer.alloc(BOMB_BYTES));
      const crc = crc32(Buffer.alloc(BOMB_BYTES));
      expect(
        await rejectionOf([
          { name: 'bomb.bin', data, method: METHOD_DEFLATE, size: LYING_SIZE, crc },
        ]),
      ).toEqual({ code: 'bad-package', reason: 'bad-zip', leftovers: [] });
    });

    test('坏 CRC（已经写出去的文件一起删掉）', async () => {
      expect(await rejectionOf([{ name: 'a.js' }, { name: 'b.js', crc: BAD_CRC }])).toEqual({
        code: 'bad-package',
        reason: 'bad-zip',
        leftovers: [],
      });
    });

    test('加密的条目', async () => {
      expect(await rejectionOf([{ name: 'a.js', flags: FLAG_UTF8 | FLAG_ENCRYPTED }])).toEqual({
        code: 'bad-package',
        reason: 'bad-zip',
        leftovers: [],
      });
    });

    test('不认的压缩方式', async () => {
      expect(await rejectionOf([{ name: 'a.js', method: UNKNOWN_METHOD }])).toEqual({
        code: 'bad-package',
        reason: 'bad-zip',
        leftovers: [],
      });
    });

    test('没标 UTF-8 的非 ASCII 文件名', async () => {
      expect(
        await rejectionOf([{ name: Buffer.from([HIGH_BYTE, 0x2e, 0x6a, 0x73]), flags: 0 }]),
      ).toEqual({ code: 'bad-package', reason: 'bad-zip', leftovers: [] });
    });

    test.skipIf(process.platform !== 'darwin')(
      'APFS 的大小写折叠比小写宽（ſ 和 s）：中央目录核不出来，写盘撞上也算重名、不抛错',
      async () => {
        expect(await rejectionOf([{ name: 'ſ.js' }, { name: 's.js' }])).toEqual({
          code: 'bad-package',
          reason: 'duplicate',
          leftovers: [],
        });
      },
    );

    test('标了 UTF-8 的名字却不是合法 UTF-8：拒，不抛错', async () => {
      expect(await rejectionOf([{ name: Buffer.from([0x61, 0xff, 0x2e, 0x6a]) }])).toEqual({
        code: 'bad-package',
        reason: 'bad-zip',
        leftovers: [],
      });
    });

    test('本地头签名不对、条目越进中央目录：拒', async () => {
      const whole = rawZip([{ name: 'a.js' }]);
      const badLocal = Buffer.from(whole);
      badLocal.writeUInt32LE(0, 0);
      expect((await unpackRaw(badLocal)).result).toMatchObject({
        problem: { params: { reason: 'bad-zip' } },
      });
      const overlong = rawZip([{ name: 'a.js', data: Buffer.from('x'), size: 1 }]);
      overlong.writeUInt32LE(LYING_SIZE, 18);
      const centralStart = overlong.length - END_RECORD_SIZE - CENTRAL_HEADER_SIZE - 'a.js'.length;
      overlong.writeUInt32LE(LYING_SIZE, centralStart + 20);
      expect((await unpackRaw(overlong)).result).toMatchObject({
        problem: { params: { reason: 'bad-zip' } },
      });
    });

    test('zip64 的记号：拒，原因带细节', async () => {
      const whole = rawZip([{ name: 'a.js' }]);
      whole.writeUInt16LE(0xff_ff, whole.length - END_RECORD_SIZE + 10);
      const { result } = await unpackRaw(whole);
      expect(result).toMatchObject({
        problem: { params: { reason: 'bad-zip', detail: '不认分卷和 zip64' } },
      });
    });

    test('不是 zip', async () => {
      const { result, leftovers } = await unpackRaw(Buffer.from('这不是 zip'));
      expect(result.ok ? undefined : result.problem).toMatchObject({
        params: { reason: 'bad-zip' },
      });
      expect(leftovers).toEqual([]);
    });

    test('截断的包：中央目录越出文件', async () => {
      const whole = rawZip([{ name: 'a.js' }]);
      const truncated = Buffer.concat([
        whole.subarray(0, LOCAL_HEADER_SIZE),
        whole.subarray(-END_RECORD_SIZE),
      ]);
      const { result } = await unpackRaw(truncated);
      expect(result.ok ? undefined : result.problem).toMatchObject({
        params: { reason: 'bad-zip' },
      });
    });
  });
});

/** 只读一个手搭包的产物清单（sha256 现算、对得上）：回诊断码、原因和暂存目录里剩下的。 */
async function manifestReading(entries: readonly RawEntry[]) {
  const directory = await scratch();
  const bytes = rawZip(entries);
  const file = join(directory, '种子 包.oaplugin');
  await writeFile(file, bytes);
  const staging = join(directory, '暂存 目录');
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const result = await readPackageManifest(file, staging, sha256);
  const leftovers = await readdir(staging).catch(() => []);
  const params = result.ok ? undefined : result.problem.params;
  return { code: result.ok ? 'ok' : result.problem.code, reason: params?.['reason'], leftovers };
}
describe('只读包里的产物清单（需求 0279）', () => {
  test('plugin.json 不是普通文件（符号链接）：不读，回 bad-manifest', async () => {
    expect(
      await manifestReading([
        { name: 'plugin.json', data: Buffer.from('/etc/passwd'), mode: SYMLINK_MODE },
      ]),
    ).toEqual({ code: 'bad-package', reason: 'bad-manifest', leftovers: [] });
  });

  test('plugin.json 写的长度超过清单的上限：不解，回 too-large', async () => {
    expect(await manifestReading([{ name: 'plugin.json', size: MAX_MANIFEST_BYTES + 1 }])).toEqual({
      code: 'bad-package',
      reason: 'too-large',
      leftovers: [],
    });
  });

  test('没有 plugin.json、读不懂：回 bad-manifest，暂存目录不留东西', async () => {
    expect(await manifestReading([{ name: 'page.js' }])).toEqual({
      code: 'bad-package',
      reason: 'bad-manifest',
      leftovers: [],
    });
    expect(
      await manifestReading([{ name: 'plugin.json', data: Buffer.from('不是 JSON') }]),
    ).toEqual({ code: 'bad-package', reason: 'bad-manifest', leftovers: [] });
  });
});
