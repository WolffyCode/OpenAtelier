import { createTestModel } from '@openatelier/testkit';
import { describe, expect, test, vi } from 'vitest';
import { createFakeHosts, createWatchableFiles, TEST_HOME, TEST_HOST } from './files-testing.ts';
import { textFileModel } from './text-file.ts';

const README = `${TEST_HOME}/README.md`;

async function openText(isOnline = true) {
  const files = createWatchableFiles({ [README]: { kind: 'file', text: '# 你好' } });
  const hosts = createFakeHosts(isOnline);
  const params = { hostId: TEST_HOST, path: README, name: 'README.md' };
  const model = await createTestModel(textFileModel, params, {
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
    await opened.model.dispatch('reveal', { target: null, hints: null });
    await vi.waitFor(() => expect(opened.model.getState().phase).toBe('ready'));
    expect(opened.model.getState().content).toMatchObject({ kind: 'text', text: '# 你好' });
    expect(readCount(opened.files)).toBe(1);
    await opened.model.dispatch('reveal', { target: null, hints: null });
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
    const file = { hostId: TEST_HOST, path: README, name: 'README.md' };
    const state = { file, phase: 'ready', content: null, failure: null } as const;
    expect(textFileModel.identity?.(state)).toEqual(file);
  });
});
