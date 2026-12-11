// 目录树模型几份单测共用：一个小项目文件夹，打开它、展开 src 的步骤
import {
  createMemoryState,
  createRecordingClipboard,
  createRecordingOpen,
  createTestModel,
  type FakeEntrySpec,
  type MemoryState,
} from '@openatelier/testkit';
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

/**
 * 建一个目录树模型：假 host、能推变化的假文件服务、记下打开请求、选择器调用和写进剪贴板的字；插件状态在内存里，
 * 几张卡要共用一份（跟同一台 host 上一样）时传同一个 `state`。
 */
export async function openTree(
  options: {
    readonly isOnline?: boolean;
    readonly picked?: string | null;
    readonly state?: MemoryState;
  } = {},
) {
  const files = createWatchableFiles(ENTRIES);
  const hosts = createFakeHosts(options.isOnline ?? true);
  const recording = createRecordingOpen();
  const clipboard = createRecordingClipboard();
  const state = options.state ?? createMemoryState();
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
    {
      fs: files.proxy,
      hosts: hosts.hosts,
      open: recording.open,
      filePicker,
      clipboard: clipboard.clipboard,
      state,
    },
  );
  return { model, files, hosts, requests: recording.requests, picks, clipboard, state };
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

/** 假文件服务收到的改盘上东西的调用（方法和入参），按先后。 */
export function writes(tree: Tree): [string, unknown][] {
  const writeMethods = new Set(['mkdir', 'createFile', 'move', 'copy', 'trash']);
  return tree.files.fake.calls
    .filter((call) => writeMethods.has(call.method))
    .map((call) => [call.method, call.input]);
}

/** 点一下这一行选中它；`isToggle` 是 ⌘ 点加选。 */
export async function select(tree: Tree, path: string, isToggle = false): Promise<void> {
  await tree.model.dispatch('clickRow', { path, isToggle, isRange: false });
}

/** 记下的一条警告：哪个日志、带的参数。 */
export interface RecordedWarning {
  readonly name: string;
  readonly args: readonly unknown[];
}

/** 从现在起记下这棵树的模型写的警告日志。 */
export function recordWarnings(tree: Tree): RecordedWarning[] {
  const warnings: RecordedWarning[] = [];
  tree.model.context.logger.exporter({
    export: (message) => {
      if (message.type === 'warn') {
        warnings.push({ name: message.name, args: message.args });
      }
    },
  });
  return warnings;
}
