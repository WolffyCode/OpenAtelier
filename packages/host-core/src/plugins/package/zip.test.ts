import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, open, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, test } from 'vitest';
import { openZipHandle, writeZip, type ZipSource } from './zip.ts';

const runCommand = promisify(execFile);
const IS_MAC = process.platform === 'darwin';
const REPEATED_LINES = 2000;
const BINARY_LENGTH = 70_000;
const BYTE_STEP = 31;
const BYTE_MASK = 0xff;

const SOURCES: readonly ZipSource[] = [
  { path: 'plugin.json', bytes: Buffer.from('{"id":"tester.zip"}') },
  { path: 'page.js', bytes: Buffer.from('export const a = 1;\n'.repeat(REPEATED_LINES)) },
  { path: 'assets/中文 空格.svg', bytes: Buffer.from('<svg/>') },
  {
    path: 'chunks/binary.bin',
    bytes: Uint8Array.from(
      { length: BINARY_LENGTH },
      (_, index) => (index * BYTE_STEP) & BYTE_MASK,
    ),
  },
];

const directories: string[] = [];

afterEach(async () => {
  for (const directory of directories.splice(0)) {
    await rm(directory, { recursive: true, force: true });
  }
});

async function scratch(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), '插件 zip-'));
  directories.push(directory);
  return directory;
}

async function readBack(file: string): Promise<Map<string, Buffer>> {
  const archive = await openZipHandle(await open(file, 'r'));
  const target = await scratch();
  try {
    const contents = new Map<string, Buffer>();
    for (const [index, entry] of archive.entries.entries()) {
      const extracted = join(target, String(index));
      await archive.extract(entry, extracted);
      contents.set(entry.path, await readFile(extracted));
    }
    return contents;
  } finally {
    await archive.close();
  }
}

describe('插件包的 zip（需求 0241）', () => {
  test('读回来每个文件字节一样，条目按路径排好、都是普通文件', async () => {
    const file = join(await scratch(), 'a.oaplugin');
    await writeZip(file, SOURCES);
    const contents = await readBack(file);
    for (const source of SOURCES) {
      expect(contents.get(source.path)?.equals(source.bytes)).toBe(true);
    }
    const archive = await openZipHandle(await open(file, 'r'));
    const paths = archive.entries.map((entry) => entry.path);
    expect(paths).toEqual(paths.toSorted());
    expect(archive.entries.every((entry) => entry.kind === 'file')).toBe(true);
    await archive.close();
  });

  test('同样的文件打两次，字节一样（顺序不同也一样）', async () => {
    const directory = await scratch();
    await writeZip(join(directory, 'a.zip'), SOURCES);
    await writeZip(join(directory, 'b.zip'), SOURCES.toReversed());
    const first = await readFile(join(directory, 'a.zip'));
    const second = await readFile(join(directory, 'b.zip'));
    expect(first.equals(second)).toBe(true);
  });

  test('unzip -t 核得过、-l 列得出每个文件', async () => {
    const file = join(await scratch(), 'a.oaplugin');
    await writeZip(file, SOURCES);
    const tested = await runCommand('unzip', ['-t', file]);
    expect(tested.stdout).toContain('No errors detected');
    const listed = await runCommand('unzip', ['-l', file]);
    expect(listed.stdout).toContain('page.js');
    expect(listed.stdout).toContain(`${String(SOURCES.length)} files`);
  });

  test.skipIf(!IS_MAC)(
    'ditto -x -k（访达用的那一套）解得开，中文空格的文件名和字节都对',
    async () => {
      const directory = await scratch();
      const file = join(directory, 'a.oaplugin');
      await writeZip(file, SOURCES);
      const target = join(directory, '解开');
      await mkdir(target);
      await runCommand('ditto', ['-x', '-k', file, target]);
      for (const source of SOURCES) {
        const bytes = await readFile(join(target, ...source.path.split('/')));
        expect(bytes.equals(source.bytes)).toBe(true);
      }
    },
  );
});
