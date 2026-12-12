import { chmod, mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { STATE_FILES } from './state-files.ts';

const PERMISSION_BITS = 0o777;
const PRIVATE_FILE = 0o600;
const PRIVATE_DIRECTORY = 0o700;
const LOCKED = 0o000;
const MISSING = 'ENOENT';
const FIRST_TEXT = '{ "version": 1, "revision": 1, "value": 1 }';
const SECOND_TEXT = '{ "version": 1, "revision": 2, "value": 2 }';
// 关不上临时文件才会有这句警告，这里的用例碰不到
const IGNORE_WARNING = (): void => undefined;

let home: string;
let file: string;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'openatelier-state-files-'));
  file = join(home, 'state', 'alice.demo', 'recent-folders.json');
});

afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

test('没有文件读出来是空的（没存过），不算错；读不了说出原因', async () => {
  expect(await STATE_FILES.read(file)).toEqual({ kind: 'text', text: '' });
  await STATE_FILES.write(file, '{}', IGNORE_WARNING);
  expect(await STATE_FILES.read(file)).toEqual({ kind: 'text', text: '{}' });
  await chmod(file, LOCKED);
  expect(await STATE_FILES.read(file)).toMatchObject({ kind: 'unreadable' });
  await chmod(file, PRIVATE_FILE);
});

test('写：所在的目录一层层建出来（0700），文件只有自己能读写（0600），不留临时文件', async () => {
  await STATE_FILES.write(file, '{ "version": 1 }', IGNORE_WARNING);
  expect(await readFile(file, 'utf8')).toBe('{ "version": 1 }');
  expect((await stat(file)).mode & PERMISSION_BITS).toBe(PRIVATE_FILE);
  expect((await stat(join(home, 'state'))).mode & PERMISSION_BITS).toBe(PRIVATE_DIRECTORY);
  expect((await stat(join(home, 'state', 'alice.demo'))).mode & PERMISSION_BITS).toBe(
    PRIVATE_DIRECTORY,
  );
  expect(await readdir(join(home, 'state', 'alice.demo'))).toEqual(['recent-folders.json']);
});

test('整份换掉：不留写了一半的，也不留临时文件', async () => {
  await STATE_FILES.write(file, '{ "version": 1, "value": ["a"] }', IGNORE_WARNING);
  await STATE_FILES.write(file, '{ "version": 1, "value": ["a", "b"] }', IGNORE_WARNING);
  expect(await readFile(file, 'utf8')).toBe('{ "version": 1, "value": ["a", "b"] }');
  expect(await readdir(join(home, 'state', 'alice.demo'))).toEqual(['recent-folders.json']);
});

test('写是先写同目录的临时文件、再改名：每写一次文件换一个 inode', async () => {
  await STATE_FILES.write(file, FIRST_TEXT, IGNORE_WARNING);
  const firstInode = (await stat(file)).ino;
  await STATE_FILES.write(file, SECOND_TEXT, IGNORE_WARNING);
  const secondInode = (await stat(file)).ino;
  // 直接往原文件里写的话 inode 不变；改名换上来的临时文件跟原文件同时存在过，inode 一定不同
  expect(secondInode).not.toBe(firstInode);
  expect(await readFile(file, 'utf8')).toBe(SECOND_TEXT);
});

test('所在的目录没有就建（0700），但不连更上级一起建：数据目录没了不替用户建出来', async () => {
  await STATE_FILES.write(file, '{}', IGNORE_WARNING);
  const stateDirectory = join(home, 'state');
  const pluginDirectory = join(stateDirectory, 'alice.demo');
  expect((await stat(stateDirectory)).mode & PERMISSION_BITS).toBe(PRIVATE_DIRECTORY);
  expect((await stat(pluginDirectory)).mode & PERMISSION_BITS).toBe(PRIVATE_DIRECTORY);

  const missingHome = join(home, 'gone');
  const underMissingHome = join(missingHome, 'state', 'alice.demo', 'recent-folders.json');
  await expect(STATE_FILES.write(underMissingHome, '{}', IGNORE_WARNING)).rejects.toMatchObject({
    code: MISSING,
  });
  await expect(stat(missingHome)).rejects.toMatchObject({ code: MISSING });
});
