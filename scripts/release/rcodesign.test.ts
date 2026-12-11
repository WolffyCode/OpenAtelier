import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { installIntoCache } from './rcodesign.ts';

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

/** 一个假的「卷」：缓存目录在 `<根>/缓存 卷/` 下面（带中文和空格），别处都当另一个卷。 */
function cacheVolume(): { readonly volume: string; readonly binary: string } {
  const root = mkdtempSync(join(tmpdir(), 'oa-rcodesign-'));
  roots.push(root);
  const volume = join(root, '缓存 卷');
  return { volume, binary: join(volume, 'tools', 'rcodesign-0.29.0', 'rcodesign') };
}

function isInside(path: string, directory: string): boolean {
  const relation = relative(directory, path);
  return relation !== '' && !relation.startsWith('..');
}

/** 照系统的改名：两头不在同一个卷上就 EXDEV（Mac mini 的家目录在外置卷，跟系统临时目录不同卷）。 */
function renameWithinVolume(volume: string): (from: string, to: string) => void {
  return (from, to) => {
    if (isInside(from, volume) !== isInside(to, volume)) {
      throw Object.assign(new Error(`EXDEV: cross-device link not permitted, rename '${from}'`), {
        code: 'EXDEV',
      });
    }
    renameSync(from, to);
  };
}

describe('rcodesign 放进缓存（缓存在外置卷上，修 EXDEV）', () => {
  test('临时目录建在缓存目录里：改名不跨卷，程序换上，临时目录删掉', () => {
    const { volume, binary } = cacheVolume();
    let workDirectory = '';

    const installed = installIntoCache(
      binary,
      (work) => {
        workDirectory = work;
        mkdirSync(join(work, 'unpacked'));
        writeFileSync(join(work, 'unpacked', 'rcodesign'), '程序');
        return join(work, 'unpacked', 'rcodesign');
      },
      renameWithinVolume(volume),
    );

    expect(installed).toBe(binary);
    expect(readFileSync(binary, 'utf8')).toBe('程序');
    expect(isInside(workDirectory, volume)).toBe(true);
    expect(existsSync(workDirectory)).toBe(false);
    expect(readdirSync(join(volume, 'tools'))).toEqual(['rcodesign-0.29.0']);
  });

  test('下载、核对失败：不放程序，临时目录照样删掉，错照样抛出', () => {
    const { volume, binary } = cacheVolume();

    expect(() =>
      installIntoCache(
        binary,
        () => {
          throw new Error('sha256 对不上');
        },
        renameWithinVolume(volume),
      ),
    ).toThrow('sha256 对不上');
    expect(existsSync(binary)).toBe(false);
    expect(readdirSync(join(volume, 'tools'))).toEqual([]);
  });
});
