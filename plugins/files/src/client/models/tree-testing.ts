// 目录树模型几份单测共用：一个小项目文件夹，打开它、展开 src 的步骤
import { createRecordingOpen, createTestModel, type FakeEntrySpec } from '@openatelier/testkit';
import type { FilePicker, PickOptions } from '@openatelier/sdk';
import { expect, vi } from 'vitest';
import { createFakeHosts, createWatchableFiles, TEST_HOME, TEST_HOST } from './files-testing.ts';
import { fileTreeModel } from './tree.ts';
import type { FileTreeState } from './tree-state.ts';

/** 测试用的项目文件夹。 */
export const ROOT = `${TEST_HOME}/app`;
export const SRC = `${ROOT}/src`;
const ENTRIES: Readonly<Record<string, FakeEntrySpec>> = {
  [`${ROOT}/README.md`]: 'file',
  [`${ROOT}/.git/HEAD`]: 'file',
  [`${ROOT}/docs/guide.md`]: 'file',
  [`${SRC}/lib/a.ts`]: 'file',
  [`${SRC}/index.ts`]: 'file',
  [`${ROOT}/z-last.txt`]: 'file',
};

/** 看得见的行，写成相对项目文件夹的路径。 */
export function rowNames(state: FileTreeState): string[] {
  return state.rows.map((row) => row.key.slice(ROOT.length + 1));
}

/** 建一个目录树模型：假 host、能推变化的假文件服务、记下打开请求和选择器调用。 */
export async function openTree(
  options: { readonly isOnline?: boolean; readonly picked?: string | null } = {},
) {
  const files = createWatchableFiles(ENTRIES);
  const hosts = createFakeHosts(options.isOnline ?? true);
  const recording = createRecordingOpen();
  const picks: PickOptions[] = [];
  const filePicker: FilePicker = {
    pick: (pickOptions) => {
      picks.push(pickOptions);
      const path = options.picked ?? null;
      return Promise.resolve(path === null ? null : { hostId: TEST_HOST, paths: [path] });
    },
  };
  const model = await createTestModel(
    fileTreeModel,
    {},
    { fs: files.proxy, hosts: hosts.hosts, open: recording.open, filePicker },
  );
  return { model, files, hosts, requests: recording.requests, picks };
}

/** 测试里的目录树。 */
export type Tree = Awaited<ReturnType<typeof openTree>>;

/** 打开项目文件夹，等第一层读出来。 */
export async function openFolder(tree: Tree): Promise<void> {
  await tree.model.dispatch('openFolder', { path: ROOT });
  await vi.waitFor(() => expect(tree.model.getState().rows.length).toBeGreaterThan(0));
}

/** 展开 src，等它里面读出来。 */
export async function expandSrc(tree: Tree): Promise<void> {
  await tree.model.dispatch('setExpanded', { path: SRC, isExpanded: true });
  await vi.waitFor(() => expect(rowNames(tree.model.getState())).toContain('src/index.ts'));
}
