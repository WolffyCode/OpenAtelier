import { createTestModel } from '@openatelier/testkit';
import { describe, expect, test, vi } from 'vitest';
import { createFakeHosts, createWatchableFiles, TEST_HOME, TEST_HOST } from './files-testing.ts';
import { textFileModel } from './text-file.ts';

const README = `${TEST_HOME}/README.md`;
const README_TARGET = { hostId: TEST_HOST, path: README, name: 'README.md' };

async function openText(isOnline = true) {
  const files = createWatchableFiles({ [README]: { kind: 'file', text: '# 你好' } });
  const hosts = createFakeHosts(isOnline);
  const model = await createTestModel(textFileModel, README_TARGET, {
    fs: files.proxy,
    hosts: hosts.hosts,
  });
  return { model, files, hosts };
}

function readCount(files: ReturnType<typeof createWatchableFiles>): number {
  return files.fake.calls.filter((call) => call.method === 'read').length;
}

describe('看文件', () => {
  test('打开就读；再打开到它（reveal）时重读一次；刚打开还在读时不重复读', async () => {
    const opened = await openText();
    await opened.model.dispatch('reveal', { target: README_TARGET, hints: null });
    await vi.waitFor(() => expect(opened.model.getState().phase).toBe('ready'));
    expect(opened.model.getState().content).toMatchObject({ kind: 'text', text: '# 你好' });
    expect(readCount(opened.files)).toBe(1);
    await opened.model.dispatch('reveal', { target: README_TARGET, hints: null });
    expect(readCount(opened.files)).toBe(2);
  });

  test('host 还没连上时等它连上再读', async () => {
    const opened = await openText(false);
    expect(opened.model.getState().phase).toBe('loading');
    expect(readCount(opened.files)).toBe(0);
    opened.hosts.setOnline(true);
    await vi.waitFor(() => expect(opened.model.getState().phase).toBe('ready'));
  });

  test('读失败记下原因，重读成了就好了', async () => {
    const opened = await openText();
    await vi.waitFor(() => expect(opened.model.getState().phase).toBe('ready'));
    opened.files.fake.failWith('read', 'PERMISSION_DENIED');
    await opened.model.dispatch('reload', {});
    expect(opened.model.getState()).toMatchObject({ phase: 'failed', failure: 'permission' });
    opened.files.fake.failWith('read', null);
    await opened.model.dispatch('reload', {});
    expect(opened.model.getState().phase).toBe('ready');
  });

  test('认「已经开着」靠哪台电脑上的哪个文件', () => {
    const state = { file: README_TARGET, phase: 'ready', content: null, failure: null } as const;
    expect(textFileModel.identity?.(state)).toEqual(README_TARGET);
  });
});

describe('reveal 的入参（需求 0115）', () => {
  const revealInput = textFileModel.commands.reveal.input;

  test.each([null, { line: 3 }, '随便什么'])(
    '提示（%j）看文件的卡一项都不认，收下、忽略，已经开着的照常重读',
    async (hints) => {
      const opened = await openText();
      await vi.waitFor(() => expect(opened.model.getState().phase).toBe('ready'));
      await opened.model.dispatch('reveal', { target: README_TARGET, hints });
      expect(readCount(opened.files)).toBe(2);
    },
  );

  test('目标多了字段、少了字段、写错了都拒；外层多了字段也拒', () => {
    expect(revealInput.safeParse({ target: README_TARGET, hints: null }).success).toBe(true);
    const rejected = [
      { target: { ...README_TARGET, line: 3 }, hints: null },
      { target: { hostId: TEST_HOST, path: README }, hints: null },
      { target: { ...README_TARGET, path: '' }, hints: null },
      { target: null, hints: null },
      { target: README_TARGET, hints: null, extra: true },
    ];
    expect(rejected.map((input) => revealInput.safeParse(input).success)).toEqual(
      rejected.map(() => false),
    );
  });
});
