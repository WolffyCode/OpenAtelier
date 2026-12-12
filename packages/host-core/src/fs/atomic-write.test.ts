// 整份换文件（需求 0280）：真文件系统外面套一层记步骤的，核「先写、再同步、再改名」的先后；哪一步失败都不改名、临时文件清掉
import { mkdtemp, open, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { writeFileAtomically, type AtomicFileSystem } from './atomic-write.ts';

const PRIVATE_FILE_MODE = 0o600;
const PERMISSION_BITS = 0o777;
const roots: string[] = [];
// 不出错的用例不会有警告；要看警告的那一条自己记
const IGNORE_WARNING = (): void => undefined;

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function targetIn(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'oa-atomic-'));
  roots.push(root);
  return join(root, '配置 文件.json');
}

/** 句柄上能指定失败的几步。 */
type HandleStep = 'write' | 'chmod' | 'sync' | 'close';

/**
 * 记下每一步（盘上操作带文件名，句柄上的操作只记名字）；`failing` 里的那几步先照做真的操作、再抛错（close 也真关掉，不漏句柄），
 * 模拟盘满、IO 出错。
 */
function recordingFileSystem(failing: readonly HandleStep[] = []): {
  files: AtomicFileSystem;
  steps: string[];
} {
  const steps: string[] = [];
  const step = async (name: HandleStep, run: () => Promise<void>): Promise<void> => {
    steps.push(name);
    await run();
    if (failing.includes(name)) {
      throw Object.assign(new Error(`EIO: ${name} 不行`), { code: 'EIO' });
    }
  };
  const files: AtomicFileSystem = {
    open: async (path, flags, mode) => {
      steps.push('open');
      const handle = await open(path, flags, mode);
      return {
        writeFile: (text: string) => step('write', () => handle.writeFile(text)),
        chmod: (fileMode: number) => step('chmod', () => handle.chmod(fileMode)),
        sync: () => step('sync', () => handle.sync()),
        close: () => step('close', () => handle.close()),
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
    { text: '{"新":1}\n', mode: PRIVATE_FILE_MODE, warn: IGNORE_WARNING },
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

test.each([
  ['写', 'write', ['open', 'write', 'close', 'remove']],
  ['设权限', 'chmod', ['open', 'write', 'chmod', 'close', 'remove']],
  ['同步到盘', 'sync', ['open', 'write', 'chmod', 'sync', 'close', 'remove']],
] as const)(
  '%s失败：不改名，原来的文件不变，临时文件清掉，错误原样抛出',
  async (_label, failing, expectedSteps) => {
    const target = await targetIn();
    await writeFile(target, '{"旧":1}\n');
    const { files, steps } = recordingFileSystem([failing]);
    await expect(
      writeFileAtomically(
        target,
        { text: '{"新":1}\n', mode: PRIVATE_FILE_MODE, warn: IGNORE_WARNING },
        files,
      ),
    ).rejects.toThrow(`EIO: ${failing} 不行`);
    expect(steps).toEqual(expectedSteps);
    expect(await readFile(target, 'utf8')).toBe('{"旧":1}\n');
    expect(await readdir(join(target, '..'))).toEqual([basename(target)]);
  },
);

test('同步失败、关掉也失败：抛同步那一步的错，关掉的错记一句警告、带临时文件的路径', async () => {
  const target = await targetIn();
  const { files } = recordingFileSystem(['sync', 'close']);
  const warnings: string[] = [];
  await expect(
    writeFileAtomically(
      target,
      { text: '{"新":1}\n', mode: PRIVATE_FILE_MODE, warn: (message) => warnings.push(message) },
      files,
    ),
  ).rejects.toThrow('EIO: sync 不行');
  expect(warnings).toHaveLength(1);
  expect(warnings[0]).toContain(`${target}.`);
  expect(warnings[0]).toContain('EIO: close 不行');
  expect(await readdir(join(target, '..'))).toEqual([]);
});

test('改名前再问一次不换了：照样同步过，不改名，原来的文件不变，临时文件清掉', async () => {
  const target = await targetIn();
  await writeFile(target, '{"旧":1}\n');
  const { files, steps } = recordingFileSystem();
  const isReplaced = await writeFileAtomically(
    target,
    {
      text: '{"新":1}\n',
      mode: PRIVATE_FILE_MODE,
      shouldReplace: async () => false,
      warn: IGNORE_WARNING,
    },
    files,
  );
  expect(isReplaced).toBe(false);
  expect(steps).toEqual(['open', 'write', 'chmod', 'sync', 'close', 'remove']);
  expect(await readFile(target, 'utf8')).toBe('{"旧":1}\n');
  expect(await readdir(join(target, '..'))).toEqual([basename(target)]);
});
