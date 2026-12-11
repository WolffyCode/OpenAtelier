import type { FsEntry } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { withPage } from './listing-changes.ts';
import {
  createPartsOf,
  nameProblemOf,
  siblingsIn,
  withDraftRow,
  type CreateEditing,
  type RenameEditing,
} from './tree-edit.ts';
import { DRAFT_KEY, flattenRows, type Listing } from './tree-rows.ts';

const ROOT = '/work/app';
const SRC = `${ROOT}/src`;

function entry(name: string, kind: FsEntry['kind'] = 'file', parent = ROOT): FsEntry {
  return { name, path: `${parent}/${name}`, kind, hidden: false, readable: true };
}

function ready(entries: readonly FsEntry[]): Listing {
  return withPage([], { entries, isLast: true });
}

const LISTINGS = new Map<string, Listing>([
  [ROOT, ready([entry('src', 'dir'), entry('README.md')])],
  [SRC, ready([entry('lib', 'dir', SRC), entry('index.ts', 'file', SRC)])],
]);

function creating(name: string, parentPath = ROOT): CreateEditing {
  return { kind: 'create', parentPath, isFolder: false, name, problem: null };
}

function renaming(name: string): RenameEditing {
  return {
    kind: 'rename',
    path: `${ROOT}/README.md`,
    originalName: 'README.md',
    parentPath: ROOT,
    isFolder: false,
    name,
    problem: null,
  };
}

describe('新建时的名字框那一行', () => {
  test('插在上级文件夹的第一项前面，缩一层；后面的行记着的上级位置往后挪', () => {
    const rows = flattenRows(ROOT, LISTINGS, new Set([SRC]));
    const shown = withDraftRow(rows, creating('', SRC), ROOT);
    expect(shown.map((row) => [row.key.replace(ROOT, ''), row.depth, row.parentIndex])).toEqual([
      ['/src', 0, -1],
      [DRAFT_KEY, 1, 0],
      ['/src/lib', 1, 0],
      ['/src/index.ts', 1, 0],
      ['/README.md', 0, -1],
    ]);
  });

  test('建在根文件夹里时在最上面；上级看不见时不插', () => {
    const rows = flattenRows(ROOT, LISTINGS, new Set());
    expect(withDraftRow(rows, creating(''), ROOT)[0]).toMatchObject({ key: DRAFT_KEY, depth: 0 });
    expect(withDraftRow(rows, creating('', `${SRC}/lib`), ROOT)).toEqual(rows);
  });
});

describe('名字框里的字能不能用', () => {
  const siblings = siblingsIn(LISTINGS.get(ROOT));

  test('新建：a/b/c.ts 拆成几段，空段和首尾空白不要', () => {
    expect(createPartsOf(' a / b//c.ts ')).toEqual(['a', 'b', 'c.ts']);
  });

  test('新建：空的、跟已有的重名、哪一段带不能用的字都不行；第一段是已有文件夹、后面还有段时建在它里面', () => {
    expect(nameProblemOf(creating(''), siblings)).toBe('empty');
    expect(nameProblemOf(creating('README.md'), siblings)).toBe('taken');
    expect(nameProblemOf(creating('src'), siblings)).toBe('taken');
    expect(nameProblemOf(creating('a/b:c.ts'), siblings)).toBe('invalid-character');
    expect(nameProblemOf(creating('src/new.ts'), siblings)).toBeNull();
    expect(nameProblemOf(creating('README.md/x.ts'), siblings)).toBe('taken');
  });

  test('改名：没改就是能用，不能跟别的项重名，不能带 /', () => {
    expect(nameProblemOf(renaming('README.md'), siblings)).toBeNull();
    expect(nameProblemOf(renaming('src'), siblings)).toBe('taken');
    expect(nameProblemOf(renaming('docs/README.md'), siblings)).toBe('invalid-character');
    expect(nameProblemOf(renaming('README.txt'), siblings)).toBeNull();
  });
});
