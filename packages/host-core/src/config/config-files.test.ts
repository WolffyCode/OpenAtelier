import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { CONFIG_FILES } from './config-files.ts';

const PERMISSION_BITS = 0o777;
const PRIVATE_FILE = 0o600;
const SHARED_FILE = 0o644;
const LOCKED = 0o000;
// 关不上临时文件才会有这句警告，这里的用例碰不到
const IGNORE_WARNING = (): void => undefined;

let directory: string;
let file: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'openatelier-config-files-'));
  file = join(directory, 'general.json');
});

afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

test('没有文件读出来是空的；读不了说出原因', async () => {
  expect(await CONFIG_FILES.read(file)).toEqual({ kind: 'text', text: '' });
  await writeFile(file, '{}');
  expect(await CONFIG_FILES.read(file)).toEqual({ kind: 'text', text: '{}' });
  await chmod(file, LOCKED);
  expect(await CONFIG_FILES.read(file)).toMatchObject({ kind: 'unreadable' });
});

test('换上新内容：新建的文件只有自己能读写，原来有的保留它的权限，不留临时文件', async () => {
  expect(await CONFIG_FILES.replace(file, { from: '', to: '{}' }, IGNORE_WARNING)).toBe(true);
  expect(await readFile(file, 'utf8')).toBe('{}');
  expect((await stat(file)).mode & PERMISSION_BITS).toBe(PRIVATE_FILE);
  await chmod(file, SHARED_FILE);
  expect(await CONFIG_FILES.replace(file, { from: '{}', to: '{ }' }, IGNORE_WARNING)).toBe(true);
  expect((await stat(file)).mode & PERMISSION_BITS).toBe(SHARED_FILE);
  expect(await readdir(directory)).toEqual(['general.json']);
});

test('文件已经不是当初读到的那样：不换，原样留着，也不留临时文件', async () => {
  await writeFile(file, '{ "language": "en" }');
  expect(
    await CONFIG_FILES.replace(file, { from: '{}', to: '{ "startup": 1 }' }, IGNORE_WARNING),
  ).toBe(false);
  expect(await readFile(file, 'utf8')).toBe('{ "language": "en" }');
  expect(await readdir(directory)).toEqual(['general.json']);
});

test('是软链接：改它指着的文件，链接还在', async () => {
  const dotfiles = join(directory, 'dotfiles');
  await mkdir(dotfiles);
  const target = join(dotfiles, 'openatelier.json');
  await writeFile(target, '{}');
  await symlink(target, file);
  expect(await CONFIG_FILES.replace(file, { from: '{}', to: '{ }' }, IGNORE_WARNING)).toBe(true);
  expect((await lstat(file)).isSymbolicLink()).toBe(true);
  expect(await readFile(target, 'utf8')).toBe('{ }');
});
