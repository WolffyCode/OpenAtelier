import * as nodeFs from 'node:fs/promises';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, posix } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { SYSTEM_TIMERS } from '../timers.ts';
import type { FileSystem } from './directory-snapshot.ts';
import type { FsSuggestion } from '@openatelier/protocol';
import { DirectorySuggestions } from './directory-suggestions.ts';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

// 临时目录在 macOS 上经过一个链接（/var → /private/var），建议给的是解析过的路径，这里先解析好
async function temporaryRoot(): Promise<string> {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'openatelier-suggest-')));
  roots.push(root);
  return root;
}

async function homeTree(): Promise<string> {
  const home = join(await temporaryRoot(), 'home');
  for (const directory of [
    'Developer/person/atelier',
    'Developer/person/diary',
    'Developer/company/atelier-fork',
    'Documents',
    '.hidden/atelier-secret',
    'node_modules/atelier-package',
    'Library/atelier-library',
    'engine-data/atelier-engine',
  ]) {
    await mkdir(join(home, directory), { recursive: true });
  }
  await writeFile(join(home, 'Documents/notes.md'), '');
  return home;
}

function suggestionsIn(home: string, fileSystem: FileSystem = nodeFs): DirectorySuggestions {
  return new DirectorySuggestions({
    fileSystem,
    rules: { path: posix },
    home,
    timers: SYSTEM_TIMERS,
    excludedPaths: [join(home, 'Library'), join(home, 'engine-data')],
  });
}

const NEVER = new AbortController().signal;

function labelsOf(suggestions: readonly FsSuggestion[]): string[] {
  return suggestions.map((suggestion) => suggestion.label);
}

function highlighted(suggestion: FsSuggestion | undefined): string {
  if (suggestion === undefined) {
    return '';
  }
  return suggestion.hits.map((index) => suggestion.label[index]).join('');
}

describe('按名字找', () => {
  test('整段名字对上的排最前；跳过点开头的、构建产物目录和排除的目录；hits 标出 label 里命中的字', async () => {
    const home = await homeTree();
    const result = await suggestionsIn(home).suggest({ input: 'atelier' }, NEVER);
    expect(labelsOf(result)).toEqual([
      '~/Developer/person/atelier',
      '~/Developer/company/atelier-fork',
    ]);
    expect(result[0]).toMatchObject({ path: join(home, 'Developer/person/atelier'), kind: 'dir' });
    expect(result[0]?.hits).toEqual([19, 20, 21, 22, 23, 24, 25]);
    expect(highlighted(result[1])).toBe('atelier');
  });

  test('名字的字按顺序出现也算（松散匹配），高亮标出对上的那几个字', async () => {
    const home = await homeTree();
    const result = await suggestionsIn(home).suggest({ input: 'dvlpr' }, NEVER);
    const developer = result.find((suggestion) => suggestion.label === '~/Developer');
    expect(highlighted(developer)).toBe('Dvlpr');
    expect(result.every((suggestion) => highlighted(suggestion) === 'Dvlpr')).toBe(true);
  });

  test('默认只给目录；要文件时给文件', async () => {
    const home = await homeTree();
    const suggestions = suggestionsIn(home);
    expect(await suggestions.suggest({ input: 'notes' }, NEVER)).toEqual([]);
    const files = await suggestions.suggest({ input: 'notes', kinds: ['file'] }, NEVER);
    expect(files).toEqual([
      expect.objectContaining({ label: '~/Documents/notes.md', kind: 'file' }),
    ]);
  });

  test('空的输入什么都不给；limit 限条数', async () => {
    const home = await homeTree();
    const suggestions = suggestionsIn(home);
    expect(await suggestions.suggest({ input: '   ' }, NEVER)).toEqual([]);
    expect(await suggestions.suggest({ input: 'atelier', limit: 1 }, NEVER)).toHaveLength(1);
  });
});

describe('按路径补全', () => {
  test('~/ 开头：从输入的上一级往下找，路径对上的排前', async () => {
    const home = await homeTree();
    const result = await suggestionsIn(home).suggest({ input: '~/Developer/per' }, NEVER);
    expect(result[0]?.label).toBe('~/Developer/person');
    expect(highlighted(result[0])).toBe('Developer/per');
  });

  test('~/ 列主目录里的项，排除的、点开头的不列', async () => {
    const home = await homeTree();
    const result = await suggestionsIn(home).suggest({ input: '~/' }, NEVER);
    expect(labelsOf(result).toSorted()).toEqual(['~/Developer', '~/Documents']);
  });

  test('写全了的路径排第一，即使它在排除的目录里', async () => {
    const home = await homeTree();
    const result = await suggestionsIn(home).suggest(
      { input: `${home}/Library/atelier-library` },
      NEVER,
    );
    expect(result[0]?.path).toBe(join(home, 'Library/atelier-library'));
  });

  test('主目录外的绝对路径：在那条路径所在的盘上找，label 是绝对路径', async () => {
    const home = await homeTree();
    const outside = join(await temporaryRoot(), 'outside');
    await mkdir(join(outside, 'projects/alpha'), { recursive: true });
    const result = await suggestionsIn(home).suggest({ input: `${outside}/proj` }, NEVER);
    expect(result[0]).toMatchObject({
      path: join(outside, 'projects'),
      label: join(outside, 'projects'),
    });
  });
});

describe('取消', () => {
  test('取消后不再往下读目录，以取消的原因失败', async () => {
    const home = await homeTree();
    for (let index = 0; index < 50; index += 1) {
      await mkdir(join(home, `Projects/p${index}/src`), { recursive: true });
    }
    let opened = 0;
    const { promise: gate, resolve: openGate } = Promise.withResolvers<void>();
    const { promise: gateReached, resolve: reachGate } = Promise.withResolvers<void>();
    const counting: FileSystem = {
      ...nodeFs,
      async opendir(path, options) {
        opened += 1;
        if (opened === 5) {
          reachGate();
          await gate;
        }
        return nodeFs.opendir(path, options);
      },
    };
    const controller = new AbortController();
    const searching = suggestionsIn(home, counting).suggest(
      { input: 'zzz-not-there' },
      controller.signal,
    );
    await gateReached;
    controller.abort(new Error('换了输入'));
    openGate();
    await expect(searching).rejects.toThrow('换了输入');
    const openedWhenStopped = opened;
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(opened).toBe(openedWhenStopped);
    expect(opened).toBeLessThan(50);
  });
});
