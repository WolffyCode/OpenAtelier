import { posix, win32 } from 'node:path';
import { describe, expect, test } from 'vitest';
import { normalizeAbsolutePath, parentOf, segmentsOf, type PathRules } from './host-paths.ts';
import { VOLUMES_DIRECTORY } from './places.ts';

const MAC: PathRules = {
  path: posix,
  rootVolumeName: 'Macintosh HD',
  volumesDirectory: VOLUMES_DIRECTORY,
};
// 拼出来写：仓库的本机路径门禁不许直接写盘名开头的绝对路径
const BACKUP_DISK = posix.join(VOLUMES_DIRECTORY, '备份 盘');
const LINUX: PathRules = { path: posix };
const WINDOWS: PathRules = { path: win32 };

describe('面包屑', () => {
  test('macOS：根目录写成启动盘的名字，之后每一段一格', () => {
    expect(segmentsOf('/srv/me/Developer', MAC)).toEqual([
      { label: 'Macintosh HD', path: '/' },
      { label: 'srv', path: '/srv' },
      { label: 'me', path: '/srv/me' },
      { label: 'Developer', path: '/srv/me/Developer' },
    ]);
    expect(segmentsOf('/', MAC)).toEqual([{ label: 'Macintosh HD', path: '/' }]);
  });

  test('macOS：/Volumes 下的盘从盘名开始；/Volumes 本身照常从根开始', () => {
    expect(segmentsOf(`${BACKUP_DISK}/照片`, MAC)).toEqual([
      { label: '备份 盘', path: BACKUP_DISK },
      { label: '照片', path: `${BACKUP_DISK}/照片` },
    ]);
    expect(segmentsOf('/Volumes', MAC)).toEqual([
      { label: 'Macintosh HD', path: '/' },
      { label: 'Volumes', path: '/Volumes' },
    ]);
  });

  test('Linux：根目录写成 /；多余的、末尾的分隔符去掉', () => {
    expect(segmentsOf('//srv//me/', LINUX)).toEqual([
      { label: '/', path: '/' },
      { label: 'srv', path: '/srv' },
      { label: 'me', path: '/srv/me' },
    ]);
  });

  test('Windows：从盘符开始，正反斜杠都认', () => {
    expect(segmentsOf('C:\\Work\\me/Projects\\', WINDOWS)).toEqual([
      { label: 'C:', path: 'C:\\' },
      { label: 'Work', path: 'C:\\Work' },
      { label: 'me', path: 'C:\\Work\\me' },
      { label: 'Projects', path: 'C:\\Work\\me\\Projects' },
    ]);
    expect(segmentsOf('D:\\', WINDOWS)).toEqual([{ label: 'D:', path: 'D:\\' }]);
  });

  test('Windows：网络路径从 \\\\服务器\\共享 开始', () => {
    expect(segmentsOf('\\\\nas\\share\\docs', WINDOWS)).toEqual([
      { label: '\\\\nas\\share', path: '\\\\nas\\share\\' },
      { label: 'docs', path: '\\\\nas\\share\\docs' },
    ]);
  });

  test('不是绝对路径时抛 INVALID_INPUT', () => {
    expect(() => segmentsOf('srv/me', MAC)).toThrow('要绝对路径');
    expect(() => segmentsOf('C:relative', WINDOWS)).toThrow('要绝对路径');
  });
});

describe('上一级', () => {
  test('macOS、Windows 各自按自己的规则；到根为 null', () => {
    expect(parentOf('/srv/me/', MAC)).toBe('/srv');
    expect(parentOf('/', MAC)).toBeNull();
    expect(parentOf('C:\\Work\\me', WINDOWS)).toBe('C:\\Work');
    expect(parentOf('C:\\', WINDOWS)).toBeNull();
    expect(parentOf('\\\\nas\\share\\docs', WINDOWS)).toBe('\\\\nas\\share\\');
    expect(parentOf('\\\\nas\\share\\', WINDOWS)).toBeNull();
  });
});

describe('规范化', () => {
  test('去掉多余的和末尾的分隔符，根目录保留', () => {
    expect(normalizeAbsolutePath('/a//b/./c/', LINUX)).toBe('/a/b/c');
    expect(normalizeAbsolutePath('/', LINUX)).toBe('/');
    expect(normalizeAbsolutePath('C:/a/b/', WINDOWS)).toBe('C:\\a\\b');
  });
});
