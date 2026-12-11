import { MAX_INLINE_ATTACHMENT_BYTES, RemoteError } from '@openatelier/sdk';
import { mkdir, mkdtemp, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { MAX_ATTACHMENT_BYTES, readAttachmentSource, readStoredFile } from './attachment-files.ts';

let root = '';

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'oa-attachment-files-'));
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

async function failureOf(promise: Promise<unknown>) {
  const error: unknown = await promise.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  if (!(error instanceof RemoteError)) {
    throw new Error(`应该是 RemoteError，实际是 ${String(error)}`);
  }
  return { code: error.code, details: error.details };
}

describe('要交给引擎的文件', () => {
  test('这台电脑上的文件：读出内容，名字是文件名，类型按扩展名认（大小写都行）', async () => {
    const path = join(root, 'Shot.PNG');
    await writeFile(path, Buffer.from([1, 2, 3]));
    const file = await readAttachmentSource({ kind: 'path', path });
    expect({ ...file, bytes: [...file.bytes] }).toEqual({
      fileName: 'Shot.PNG',
      mimeType: 'image/png',
      bytes: [1, 2, 3],
    });
  });

  test('认不出的扩展名、没有扩展名：当二进制文件', async () => {
    const odd = join(root, 'data.xyz');
    const bare = join(root, 'Makefile');
    await writeFile(odd, 'x');
    await writeFile(bare, 'all:');
    await expect(readAttachmentSource({ kind: 'path', path: odd })).resolves.toMatchObject({
      mimeType: 'application/octet-stream',
    });
    await expect(readAttachmentSource({ kind: 'path', path: bare })).resolves.toMatchObject({
      mimeType: 'application/octet-stream',
    });
  });

  test('客户端给的 base64：解出内容，名字、类型照它给的', async () => {
    const file = await readAttachmentSource({
      kind: 'data',
      name: 'paste.png',
      mimeType: 'image/png',
      data: Buffer.from([9, 8]).toString('base64'),
    });
    expect({ ...file, bytes: [...file.bytes] }).toEqual({
      fileName: 'paste.png',
      mimeType: 'image/png',
      bytes: [9, 8],
    });
  });

  test('不在：NOT_FOUND；是目录：INVALID_INPUT（notFile）；不是绝对路径：INVALID_INPUT', async () => {
    const folder = join(root, 'folder');
    await mkdir(folder);
    expect(
      await failureOf(readAttachmentSource({ kind: 'path', path: join(root, 'gone') })),
    ).toEqual({ code: 'NOT_FOUND', details: undefined });
    expect(await failureOf(readAttachmentSource({ kind: 'path', path: folder }))).toEqual({
      code: 'INVALID_INPUT',
      details: { reason: 'notFile' },
    });
    expect(
      (await failureOf(readAttachmentSource({ kind: 'path', path: 'relative/a.png' }))).code,
    ).toBe('INVALID_INPUT');
  });

  test('这台电脑上的文件超过 50MB（引擎的上限）：INVALID_INPUT（tooLarge），不读内容', async () => {
    const huge = join(root, 'huge.mov');
    await writeFile(huge, '');
    await truncate(huge, MAX_ATTACHMENT_BYTES + 1);
    expect(await failureOf(readAttachmentSource({ kind: 'path', path: huge }))).toEqual({
      code: 'INVALID_INPUT',
      details: { reason: 'tooLarge' },
    });
  });

  test('经连接传来的 base64 超过 32MB：INVALID_INPUT（tooLarge）', async () => {
    const pasted = Buffer.alloc(MAX_INLINE_ATTACHMENT_BYTES + 1).toString('base64');
    const data = { kind: 'data' as const, name: 'big.png', mimeType: 'image/png', data: pasted };
    expect(await failureOf(readAttachmentSource(data))).toEqual({
      code: 'INVALID_INPUT',
      details: { reason: 'tooLarge' },
    });
  });
});

describe('看引擎存下的文件', () => {
  test('上传目录里的文件：回 base64 和按扩展名认的类型', async () => {
    const uploads = join(root, 'uploads');
    await mkdir(join(uploads, 'upload_1'), { recursive: true });
    await writeFile(join(uploads, 'upload_1', 'shot.png'), Buffer.from([7, 7]));
    await expect(readStoredFile(join(uploads, 'upload_1', 'shot.png'), uploads)).resolves.toEqual({
      data: Buffer.from([7, 7]).toString('base64'),
      mimeType: 'image/png',
    });
  });

  test('不在上传目录里（包括经链接跳出去的）：INVALID_INPUT（notUpload）；不在了：NOT_FOUND', async () => {
    const uploads = join(root, 'uploads-2');
    await mkdir(join(uploads, 'upload_1'), { recursive: true });
    const outside = join(root, 'secret.png');
    await writeFile(outside, 'x');
    await symlink(outside, join(uploads, 'upload_1', 'link.png'));
    expect(await failureOf(readStoredFile(outside, uploads))).toEqual({
      code: 'INVALID_INPUT',
      details: { reason: 'notUpload' },
    });
    expect(await failureOf(readStoredFile(join(uploads, 'upload_1', 'link.png'), uploads))).toEqual(
      {
        code: 'INVALID_INPUT',
        details: { reason: 'notUpload' },
      },
    );
    expect(
      (await failureOf(readStoredFile(join(uploads, 'upload_1', 'gone.png'), uploads))).code,
    ).toBe('NOT_FOUND');
    expect((await failureOf(readStoredFile(outside, join(root, 'no-uploads')))).code).toBe(
      'NOT_FOUND',
    );
  });

  test('超过 32MB 的不读回来（base64 经连接传会撑断连接）：INVALID_INPUT（tooLarge）', async () => {
    const uploads = join(root, 'uploads-3');
    await mkdir(join(uploads, 'upload_1'), { recursive: true });
    const big = join(uploads, 'upload_1', 'big.png');
    await writeFile(big, '');
    await truncate(big, MAX_INLINE_ATTACHMENT_BYTES + 1);
    expect(await failureOf(readStoredFile(big, uploads))).toEqual({
      code: 'INVALID_INPUT',
      details: { reason: 'tooLarge' },
    });
  });
});
