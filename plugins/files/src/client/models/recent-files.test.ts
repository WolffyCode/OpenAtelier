import { RemoteError, type FsFoundItem } from '@openatelier/sdk';
import { createMemoryState } from '@openatelier/testkit';
import { describe, expect, test, vi } from 'vitest';
import { recentFilesState } from '../../shared/index.ts';
import { recentFilesIn, withOpenedFile, withOpenedIn } from './recent-files.ts';
import { openFolder, openTree, recordWarnings, ROOT, SRC, type Tree } from './tree-testing.ts';

const INDEX = `${SRC}/index.ts`;
const INDEX_FOUND: FsFoundItem = {
  path: INDEX,
  kind: 'file',
  segments: [
    { label: 'src', path: SRC },
    { label: 'index.ts', path: INDEX },
  ],
  hits: [],
};
const FILES_PER_FOLDER = 20;
const FOLDERS_KEPT = 10;

function fileIn(root: string, name: string): FsFoundItem {
  return { ...INDEX_FOUND, path: `${root}/${name}` };
}

async function openIndex(tree: Tree): Promise<void> {
  await tree.model.dispatch('setExpanded', { path: SRC, isExpanded: true });
  await vi.waitFor(() =>
    expect(tree.model.getState().rows.some((row) => row.key === INDEX)).toBe(true),
  );
  await tree.model.dispatch('openRow', { path: INDEX, placement: 'rule' });
}

describe('最近打开的文件的规矩（需求 0092、0115）', () => {
  test('一个文件夹里：新的在前、同一个文件只留一条、最多 20 条', () => {
    const many = Array.from({ length: 25 }, (_unused, index) =>
      fileIn(ROOT, `f${String(index)}.ts`),
    );
    const files = many.reduce<FsFoundItem[]>((list, file) => withOpenedFile(list, file), []);
    expect(files).toHaveLength(FILES_PER_FOLDER);
    expect(files[0]?.path).toBe(`${ROOT}/f24.ts`);
    expect(withOpenedFile(files, many[24] ?? INDEX_FOUND)).toHaveLength(FILES_PER_FOLDER);
  });

  test('按文件夹分开记：刚在哪个文件夹里打开的排最前，最多记 10 个文件夹', () => {
    const roots = Array.from({ length: 12 }, (_unused, index) => `/work/p${String(index)}`);
    const folders = roots.reduce<ReturnType<typeof withOpenedIn>>(
      (list, root) => withOpenedIn(list, { root, file: fileIn(root, 'a.ts') }),
      [],
    );
    expect(folders.map((folder) => folder.root)).toEqual(roots.slice(2).toReversed());
    expect(folders).toHaveLength(FOLDERS_KEPT);
    const again = withOpenedIn(folders, { root: '/work/p5', file: fileIn('/work/p5', 'b.ts') });
    expect(again[0]?.root).toBe('/work/p5');
    expect(recentFilesIn(again, '/work/p5').map((file) => file.path)).toEqual([
      '/work/p5/b.ts',
      '/work/p5/a.ts',
    ]);
    expect(recentFilesIn(again, '/work/none')).toEqual([]);
  });
});

describe('目录树卡把最近打开的文件记在插件状态里（需求 0115）', () => {
  test('在树里打开文件就记进状态，带着它从文件夹下面第一层起的每一段', async () => {
    const state = createMemoryState();
    const tree = await openTree({ state });
    await openFolder(tree);
    await openIndex(tree);
    expect(recentFilesIn(state.get(recentFilesState), ROOT)).toEqual([INDEX_FOUND]);
  });

  test('记不进去（没连上本机 host）时文件照样打开，不报错', async () => {
    const state = createMemoryState();
    const tree = await openTree({ state });
    await openFolder(tree);
    const warnings = recordWarnings(tree);
    const offline = new RemoteError({ code: 'UNAVAILABLE', message: '没连上' });
    state.failNextUpdate(offline);
    await openIndex(tree);
    expect(tree.requests.at(-1)).toMatchObject({ target: { path: INDEX } });
    expect(state.get(recentFilesState)).toEqual([]);
    await vi.waitFor(() =>
      expect(warnings).toEqual([{ name: 'files', args: ['状态 recent-files 没记下', offline] }]),
    );
  });
});
