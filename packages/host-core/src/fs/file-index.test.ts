import * as nodeFs from 'node:fs/promises';
import { mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { join, posix } from 'node:path';
import type { FsKind } from '@openatelier/protocol';
import { describe, expect, test, vi } from 'vitest';
import { SYSTEM_TIMERS } from '../timers.ts';
import { FileIndex, type IndexQuery } from './file-index.ts';
import { temporaryRoots } from './fs-testing.ts';

const temporaryRoot = temporaryRoots('openatelier-fs-index-');
const ALL: ReadonlySet<FsKind> = new Set(['file', 'dir']);
const NEVER = new AbortController().signal;

async function project(): Promise<string> {
  const root = await temporaryRoot();
  const files: Record<string, string> = {
    '.gitignore': 'node_modules/\n*.log\n!keep.log\n',
    'src/file-picker-menu.ts': '',
    'src/tree/tree-rows.ts': '',
    'src/.gitignore': 'generated/\n',
    'src/generated/out.ts': '',
    'node_modules/pkg/index.js': '',
    'debug.log': '',
    'keep.log': '',
    '.git/HEAD': '',
    '.DS_Store': '',
    'vendor/cordis/index.ts': '',
    'engine-data/secret.ts': '',
  };
  for (const [relative, text] of Object.entries(files)) {
    await mkdir(join(root, relative, '..'), { recursive: true });
    await writeFile(join(root, relative), text);
  }
  await mkdir(join(root, 'elsewhere'));
  await writeFile(join(root, 'elsewhere', 'hidden-behind-link.ts'), '');
  await symlink(join(root, 'elsewhere'), join(root, 'link-to-dir'));
  return root;
}

async function built(root: string): Promise<FileIndex> {
  const index = new FileIndex({
    root,
    fileSystem: nodeFs,
    rules: { path: posix },
    timers: SYSTEM_TIMERS,
    excludedPaths: new Set([join(root, 'engine-data')]),
  });
  await index.rebuild();
  return index;
}

function find(index: FileIndex, query: string, options: Partial<IndexQuery> = {}) {
  return index.search({ query, kinds: ALL, isContiguous: false, limit: 50, ...options });
}

function relativesOf(index: FileIndex, query: string, options: Partial<IndexQuery> = {}): string[] {
  return find(index, query, options).items.map((item) => item.path.slice(index.root.length + 1));
}

describe('建文件清单', () => {
  test('照各层的 .gitignore（含 ! 改回来的），不进 .git、.DS_Store 和排除的目录，不跟着链接进目录', async () => {
    const root = await project();
    const index = await built(root);
    expect(relativesOf(index, 'index')).toEqual(['vendor/cordis/index.ts']);
    expect(relativesOf(index, 'log')).toEqual(['keep.log']);
    expect(relativesOf(index, 'out')).toEqual([]);
    expect(relativesOf(index, 'head')).toEqual([]);
    expect(relativesOf(index, 'secret')).toEqual([]);
    expect(relativesOf(index, 'link-to-dir')).toEqual(['link-to-dir']);
    expect(relativesOf(index, 'hidden-behind')).toEqual(['elsewhere/hidden-behind-link.ts']);
    expect(index.isTruncated).toBe(false);
  });

  test('每条结果带从文件夹往下的各级和名字里命中的字；文件夹也能找到，能只要文件', async () => {
    const root = await project();
    const index = await built(root);
    const [first] = find(index, 'fpm').items;
    expect(first).toEqual({
      path: join(root, 'src', 'file-picker-menu.ts'),
      kind: 'file',
      segments: [
        { label: 'src', path: join(root, 'src') },
        { label: 'file-picker-menu.ts', path: join(root, 'src', 'file-picker-menu.ts') },
      ],
      hits: [0, 5, 12],
    });
    expect(relativesOf(index, 'tree')).toEqual(['src/tree', 'src/tree/tree-rows.ts']);
    expect(relativesOf(index, 'tree', { kinds: new Set(['file']) })).toEqual([
      'src/tree/tree-rows.ts',
    ]);
  });

  test('结果多于上限时只给前几条并标明还有', async () => {
    const root = await project();
    const index = await built(root);
    const result = find(index, 's', { limit: 2 });
    expect(result.items).toHaveLength(2);
    expect(result.isTruncated).toBe(true);
  });

  test('接着上一次打字时只在上一次的命中里筛，结果跟从头找一样', async () => {
    const root = await project();
    const index = await built(root);
    find(index, 't');
    const narrowed = relativesOf(index, 'tre');
    const fresh = await built(root);
    expect(narrowed).toEqual(relativesOf(fresh, 'tre'));
  });
});

describe('盘上变了', () => {
  test('加了、删了的文件和整个新文件夹跟着变；被忽略的目录里加的不进来', async () => {
    const root = await project();
    const index = await built(root);
    await mkdir(join(root, 'docs', 'guide'), { recursive: true });
    await writeFile(join(root, 'docs', 'guide', 'intro.md'), '');
    await writeFile(join(root, 'node_modules', 'pkg', 'intro.js'), '');
    await rm(join(root, 'src', 'file-picker-menu.ts'));
    await index.applyChanges(['docs', 'node_modules/pkg/intro.js', 'src/file-picker-menu.ts']);
    expect(relativesOf(index, 'intro')).toEqual(['docs/guide/intro.md']);
    expect(relativesOf(index, 'fpm')).toEqual([]);
    await rm(join(root, 'docs'), { recursive: true });
    await index.applyChanges(['docs']);
    expect(relativesOf(index, 'intro')).toEqual([]);
  });

  test('改了 .gitignore 整个重建', async () => {
    const root = await project();
    const index = await built(root);
    await writeFile(join(root, '.gitignore'), 'vendor/\n');
    await index.applyChanges(['.gitignore']);
    expect(relativesOf(index, 'cordis')).toEqual([]);
    expect(relativesOf(index, 'pkg')).toEqual(['node_modules/pkg', 'node_modules/pkg/index.js']);
  });

  test('上一遍还没列完又要从头列：等它列完再列，不把它读到的旧样子写回清单（需求 0121）', async () => {
    const root = await temporaryRoot();
    await writeFile(join(root, '.gitignore'), '');
    await writeFile(join(root, 'old.ts'), '');
    const firstReadHeld = Promise.withResolvers<void>();
    let reads = 0;
    const index = new FileIndex({
      root,
      // 第一遍读到根目录的名字（还有 old.ts）以后，卡在读 .gitignore 上
      fileSystem: {
        ...nodeFs,
        readFile: async (path, encoding) => {
          reads += 1;
          if (reads === 1) {
            await firstReadHeld.promise;
          }
          return nodeFs.readFile(path, encoding);
        },
      },
      rules: { path: posix },
      timers: SYSTEM_TIMERS,
      excludedPaths: new Set(),
    });
    const first = index.rebuild();
    await vi.waitFor(() => expect(reads).toBe(1));
    await rm(join(root, 'old.ts'));
    const second = index.rebuild();
    firstReadHeld.resolve();
    await Promise.all([first, second]);
    expect(relativesOf(index, 'old')).toEqual([]);
  });

  test('放掉以后还在建的停下，等它的查询以取消失败', async () => {
    const root = await project();
    const index = new FileIndex({
      root,
      fileSystem: nodeFs,
      rules: { path: posix },
      timers: SYSTEM_TIMERS,
      excludedPaths: new Set(),
    });
    const building = index.rebuild();
    index.dispose();
    await expect(building).rejects.toThrow('文件清单不用了');
    await expect(index.whenReady(NEVER)).rejects.toThrow('文件清单不用了');
  });
});
