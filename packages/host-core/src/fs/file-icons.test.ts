import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { describe, expect, test } from 'vitest';
import { iconsOf, type IconSystem } from './file-icons.ts';
import { codeOf, temporaryRoots } from './fs-testing.ts';
import { runSystemCommand } from './system-command.ts';

const NEVER = new AbortController().signal;
const temporaryRoot = temporaryRoots('openatelier-icons-');
// PNG 文件头之后，IHDR 块里宽、高各 4 个字节的位置
const PNG_WIDTH_OFFSET = 16;
const PNG_HEIGHT_OFFSET = 20;
const PNG_SIGNATURE = '89504e470d0a1a0a';
const SIGNATURE_BYTES = 8;

/** 假的系统命令：记下怎么调的，打印给定的那段。 */
function printing(stdout: string) {
  const runs: { file: string; args: readonly string[] }[] = [];
  const system: IconSystem = {
    platform: 'darwin',
    rules: { path: posix },
    run: async (file, args) => {
      runs.push({ file, args });
      return { stdout };
    },
  };
  return { system, runs };
}

function pixelsOf(base64: string): { width: number; height: number; signature: string } {
  const bytes = Buffer.from(base64, 'base64');
  return {
    signature: bytes.subarray(0, SIGNATURE_BYTES).toString('hex'),
    width: bytes.readUInt32BE(PNG_WIDTH_OFFSET),
    height: bytes.readUInt32BE(PNG_HEIGHT_OFFSET),
  };
}

describe('系统里的图标', () => {
  test('同样的图只给一份，每一项写用第几张；给不出的是 null', async () => {
    const paths = ['/data/a.ts', '/data/b.md', '/data/c.ts', '/data/gone'];
    const { system } = printing(JSON.stringify(['TS', 'MD', 'TS', null]));
    const result = await iconsOf({ paths, size: 'small' }, system, NEVER);
    expect(result).toEqual({ images: ['TS', 'MD'], icons: [0, 1, 0, null] });
  });

  test('经 osascript 跑，小的画 32 像素、大的画 128 像素，路径原样一个一个传', async () => {
    const paths = ['/data/有 空格.txt', '/data/b'];
    const { system, runs } = printing(JSON.stringify([null, null]));
    await iconsOf({ paths, size: 'small' }, system, NEVER);
    await iconsOf({ paths, size: 'large' }, system, NEVER);
    expect(runs.map((run) => run.file)).toEqual(['/usr/bin/osascript', '/usr/bin/osascript']);
    expect(runs.map((run) => run.args.slice(0, 2))).toEqual([
      ['-l', 'JavaScript'],
      ['-l', 'JavaScript'],
    ]);
    expect(runs.map((run) => run.args.slice(-3))).toEqual([
      ['32', ...paths],
      ['128', ...paths],
    ]);
  });

  test('路径先规范化；不是绝对路径回 INVALID_INPUT，不跑命令', async () => {
    const { system, runs } = printing(JSON.stringify([null]));
    await iconsOf({ paths: ['/data/x/../a.txt'], size: 'small' }, system, NEVER);
    expect(runs[0]?.args.at(-1)).toBe('/data/a.txt');
    const relative = iconsOf({ paths: ['a.txt'], size: 'small' }, system, NEVER);
    expect(await codeOf(relative)).toBe('INVALID_INPUT');
    expect(runs).toHaveLength(1);
  });

  test('命令打印的不是一项一个的样子时算失败，不瞎对应', async () => {
    const tooFew = printing(JSON.stringify(['TS']));
    await expect(
      iconsOf({ paths: ['/data/a', '/data/b'], size: 'small' }, tooFew.system, NEVER),
    ).rejects.toThrow('对不上这一批');
    const garbled = printing('not json');
    await expect(
      iconsOf({ paths: ['/data/a'], size: 'small' }, garbled.system, NEVER),
    ).rejects.toThrow('对不上这一批');
  });

  test('不是 Mac：这台电脑的后台还给不了，回 UNAVAILABLE', async () => {
    const { system } = printing('[]');
    const attempt = iconsOf(
      { paths: ['/data/a'], size: 'small' },
      { ...system, platform: 'linux' },
      NEVER,
    );
    expect(await codeOf(attempt)).toBe('UNAVAILABLE');
  });

  test.runIf(process.platform === 'darwin')(
    'Mac 上真画一次：文件、文件夹、断了的符号链接都有图，像素照档位；不在的是 null',
    async () => {
      const root = await temporaryRoot();
      await writeFile(join(root, 'notes.txt'), 'x');
      await mkdir(join(root, 'folder'));
      await symlink(join(root, 'missing-target'), join(root, 'broken'));
      const paths = ['notes.txt', 'folder', 'broken', 'not-there'].map((name) => join(root, name));
      const system: IconSystem = {
        platform: 'darwin',
        rules: { path: posix },
        run: runSystemCommand,
      };
      const small = await iconsOf({ paths, size: 'small' }, system, NEVER);
      expect(small.icons.map((index) => index === null)).toEqual([false, false, false, true]);
      expect(new Set(small.icons.slice(0, 2)).size).toBe(2);
      for (const image of small.images) {
        expect(pixelsOf(image)).toEqual({ signature: PNG_SIGNATURE, width: 32, height: 32 });
      }
      const large = await iconsOf({ paths: paths.slice(0, 1), size: 'large' }, system, NEVER);
      expect(pixelsOf(large.images[0] ?? '')).toEqual({
        signature: PNG_SIGNATURE,
        width: 128,
        height: 128,
      });
    },
  );
});
