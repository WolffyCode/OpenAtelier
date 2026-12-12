// 整份换文件（需求 0280）：真文件系统外面套一层记步骤的，核「先写、再同步、再改名」的先后；同步失败不改名、临时文件清掉
import { mkdtemp, open, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { writeFileAtomically, type AtomicFileSystem } from './atomic-write.ts';

const PRIVATE_FILE_MODE = 0o600;
const PERMISSION_BITS = 0o777;
const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function targetIn(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'oa-atomic-'));
  roots.push(root);
  return join(root, '配置 文件.json');
}

/** 记下每一步（盘上操作带文件名，句柄上的操作只记名字）；`failing` 那一步抛错，模拟盘满、IO 出错。 */
function recordingFileSystem(failing?: 'sync'): { files: AtomicFileSystem; steps: string[] } {
  const steps: string[] = [];
  const files: AtomicFileSystem = {
    open: async (path, flags, mode) => {
      steps.push('open');
      const handle = await open(path, flags, mode);
      return {
        writeFile: async (text: string) => {
          steps.push('write');
          await handle.writeFile(text);
        },
        chmod: async (fileMode: number) => {
          steps.push('chmod');
          await handle.chmod(fileMode);
        },
        sync: async () => {
          steps.push('sync');
          if (failing === 'sync') {
            throw Object.assign(new Error('EIO: 同步不了'), { code: 'EIO' });
          }
          await handle.sync();
        },
        close: async () => {
          steps.push('close');
          await handle.close();
        },
      };
    },
    rename: async (from, to) => {
      steps.push(`rename → ${basename(to)}`);
      await rename(from, to);
    },
    remove: async (path) => {
      steps.push('remove');
      await rm(path, { force: true });
    },
  };
  return { files, steps };
}

test('先写临时文件、设权限、同步到盘、关掉，再改名；最后收临时文件（需求 0280）', async () => {
  const target = await targetIn();
  const { files, steps } = recordingFileSystem();
  const isReplaced = await writeFileAtomically(
    target,
    { text: '{"新":1}\n', mode: PRIVATE_FILE_MODE },
    files,
  );
  expect(isReplaced).toBe(true);
  expect(steps).toEqual([
    'open',
    'write',
    'chmod',
    'sync',
    'close',
    'rename → 配置 文件.json',
    'remove',
  ]);
  expect(await readFile(target, 'utf8')).toBe('{"新":1}\n');
  expect((await stat(target)).mode & PERMISSION_BITS).toBe(PRIVATE_FILE_MODE);
  expect(await readdir(join(target, '..'))).toEqual([basename(target)]);
});

test('同步到盘失败：不改名，原来的文件不变，临时文件清掉，错误原样抛出', async () => {
  const target = await targetIn();
  await writeFile(target, '{"旧":1}\n');
  const { files, steps } = recordingFileSystem('sync');
  await expect(
    writeFileAtomically(target, { text: '{"新":1}\n', mode: PRIVATE_FILE_MODE }, files),
  ).rejects.toThrow('EIO');
  expect(steps).toEqual(['open', 'write', 'chmod', 'sync', 'close', 'remove']);
  expect(await readFile(target, 'utf8')).toBe('{"旧":1}\n');
  expect(await readdir(join(target, '..'))).toEqual([basename(target)]);
});

test('改名前再问一次不换了：照样同步过，不改名，原来的文件不变，临时文件清掉', async () => {
  const target = await targetIn();
  await writeFile(target, '{"旧":1}\n');
  const { files, steps } = recordingFileSystem();
  const isReplaced = await writeFileAtomically(
    target,
    { text: '{"新":1}\n', mode: PRIVATE_FILE_MODE, shouldReplace: async () => false },
    files,
  );
  expect(isReplaced).toBe(false);
  expect(steps).toEqual(['open', 'write', 'chmod', 'sync', 'close', 'remove']);
  expect(await readFile(target, 'utf8')).toBe('{"旧":1}\n');
  expect(await readdir(join(target, '..'))).toEqual([basename(target)]);
});
