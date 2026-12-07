import { execFile } from 'node:child_process';
import * as nodeFs from 'node:fs/promises';
import { chmod, mkdir, symlink, writeFile } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { promisify } from 'node:util';
import { FS_READ_MAX_BYTES } from '@openatelier/protocol';
import { describe, expect, test } from 'vitest';
import { SYSTEM_TIMERS } from '../timers.ts';
import type { FileSystem } from './directory-snapshot.ts';
import { readFileContent, type FileContentContext } from './file-content.ts';
import { codeOf, manualTimers, temporaryRoots } from './fs-testing.ts';

const CONTEXT: FileContentContext = {
  fileSystem: nodeFs,
  rules: { path: posix },
  timers: SYSTEM_TIMERS,
};
const NEVER = new AbortController().signal;
const LOCKED = 0o000;
const BOM = '﻿';
// 一个汉字在 UTF-8 里占 3 个字节
const HAN = '字';
const HAN_BYTES = 3;
const temporaryRoot = temporaryRoots('openatelier-fs-read-');

function read(path: string, context: FileContentContext = CONTEXT) {
  return readFileContent(path, context, NEVER);
}

describe('read', () => {
  test('文本文件给全部文字、大小和修改时间；开头的 BOM 不算进文字', async () => {
    const root = await temporaryRoot();
    const path = join(root, 'README.md');
    await writeFile(path, `${BOM}# 标题\n正文\n`);
    const content = await read(path);
    expect(content).toEqual({
      kind: 'text',
      text: '# 标题\n正文\n',
      isTruncated: false,
      size: Buffer.byteLength(`${BOM}# 标题\n正文\n`),
      mtime: (await nodeFs.stat(path)).mtime.toISOString(),
    });
  });

  test('空文件是文字为空的文本', async () => {
    const root = await temporaryRoot();
    await writeFile(join(root, 'empty.txt'), '');
    expect(await read(join(root, 'empty.txt'))).toMatchObject({
      kind: 'text',
      text: '',
      isTruncated: false,
      size: 0,
    });
  });

  test('超过上限只给前面一段、标明没读完；截在汉字中间时扔掉那半个字', async () => {
    const root = await temporaryRoot();
    const path = join(root, 'big.log');
    // 前面凑到离上限差 1 个字节，下一个汉字的 3 个字节跨过上限
    const head = 'a'.repeat(FS_READ_MAX_BYTES - 1);
    await writeFile(path, `${head}${HAN.repeat(2)}`);
    const content = await read(path);
    expect(content.kind).toBe('text');
    expect(content).toMatchObject({
      isTruncated: true,
      size: FS_READ_MAX_BYTES - 1 + HAN_BYTES * 2,
    });
    expect(content.kind === 'text' && content.text === head).toBe(true);
  });

  test('有 0 字节、UTF-8 解不开、控制字符超过三成的算二进制，只给大小和修改时间', async () => {
    const root = await temporaryRoot();
    const samples = {
      'zero.bin': new Uint8Array([0x68, 0x00, 0x69]),
      'latin1.txt': new Uint8Array([0x63, 0x61, 0x66, 0xe9]),
      'control.dat': new Uint8Array([0x01, 0x02, 0x41, 0x03]),
    };
    for (const [name, bytes] of Object.entries(samples)) {
      await writeFile(join(root, name), bytes);
      const content = await read(join(root, name));
      expect(content).toEqual({
        kind: 'binary',
        size: bytes.length,
        mtime: (await nodeFs.stat(join(root, name))).mtime.toISOString(),
      });
    }
  });

  test('制表、换行、回车不算控制字符', async () => {
    const root = await temporaryRoot();
    await writeFile(join(root, 'table.tsv'), '\t\t\r\n\t\r\n');
    expect(await read(join(root, 'table.tsv'))).toMatchObject({ kind: 'text' });
  });

  test('符号链接读它指向的文件', async () => {
    const root = await temporaryRoot();
    await writeFile(join(root, 'note.md'), 'hello');
    await symlink(join(root, 'note.md'), join(root, 'link'));
    expect(await read(join(root, 'link'))).toMatchObject({ kind: 'text', text: 'hello', size: 5 });
  });

  test('不存在、是目录、是管道回 NOT_FOUND，管道不会卡住；相对路径 INVALID_INPUT', async () => {
    const root = await temporaryRoot();
    await mkdir(join(root, 'folder'));
    await promisify(execFile)('mkfifo', [join(root, 'pipe')]);
    expect(await codeOf(read(join(root, 'nope')))).toBe('NOT_FOUND');
    expect(await codeOf(read(join(root, 'folder')))).toBe('NOT_FOUND');
    expect(await codeOf(read(join(root, 'pipe')))).toBe('NOT_FOUND');
    expect(await codeOf(read('relative.md'))).toBe('INVALID_INPUT');
  });

  test.runIf(process.getuid?.() !== 0)('没权限读回 PERMISSION_DENIED', async () => {
    const root = await temporaryRoot();
    const path = join(root, 'secret.txt');
    await writeFile(path, 'x');
    await chmod(path, LOCKED);
    expect(await codeOf(read(path))).toBe('PERMISSION_DENIED');
  });

  test('读盘挂住时到 5 秒回 TIMEOUT', async () => {
    const root = await temporaryRoot();
    await writeFile(join(root, 'stuck.txt'), 'x');
    const timers = manualTimers();
    const { promise: opened, resolve: reachOpen } = Promise.withResolvers<void>();
    const hanging: FileSystem = {
      ...nodeFs,
      open() {
        reachOpen();
        return new Promise(() => undefined);
      },
    };
    const reading = codeOf(
      read(join(root, 'stuck.txt'), { ...CONTEXT, fileSystem: hanging, timers }),
    );
    await opened;
    timers.advance(5000);
    expect(await reading).toBe('TIMEOUT');
  });
});
