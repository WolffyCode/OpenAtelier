import * as nodeFs from 'node:fs/promises';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, posix } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { codeOf } from './fs-testing.ts';
import type { PathEntryContext } from './path-entries.ts';
import { taggedEntries } from './tagged.ts';

const CONTEXT: PathEntryContext = { fileSystem: nodeFs, rules: { path: posix }, hasPackages: true };
const NEVER = new AbortController().signal;
const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function temporaryRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'openatelier-tagged-'));
  roots.push(root);
  return root;
}

function finding(paths: readonly string[]) {
  const runs: { file: string; args: readonly string[] }[] = [];
  return {
    runs,
    run: async (file: string, args: readonly string[]) => {
      runs.push({ file, args });
      return { stdout: paths.map((path) => `${path}\0`).join('') };
    },
  };
}

describe('带某个标签的项', () => {
  test('Spotlight 找到的路径翻成条目，按名字排；已经不在了的跳过', async () => {
    const root = await temporaryRoot();
    await writeFile(join(root, 'b.txt'), 'x');
    await mkdir(join(root, 'A 目录'));
    const { run, runs } = finding([join(root, 'b.txt'), join(root, 'gone'), join(root, 'A 目录')]);
    const result = await taggedEntries(
      '红色',
      { platform: 'darwin', run, entries: CONTEXT },
      NEVER,
    );
    expect(result.isTruncated).toBe(false);
    expect(result.entries.map((entry) => [entry.name, entry.kind])).toEqual([
      ['A 目录', 'dir'],
      ['b.txt', 'file'],
    ]);
    expect(runs).toEqual([{ file: '/usr/bin/mdfind', args: ['-0', 'kMDItemUserTags == "红色"'] }]);
  });

  test('标签名里的引号和反斜杠转义掉，不会拼成别的查询', async () => {
    const { run, runs } = finding([]);
    await taggedEntries('a"b\\c', { platform: 'darwin', run, entries: CONTEXT }, NEVER);
    expect(runs[0]?.args).toEqual(['-0', 'kMDItemUserTags == "a\\"b\\\\c"']);
  });

  test('多过 500 项只给前 500 项，写明截断了', async () => {
    const root = await temporaryRoot();
    await writeFile(join(root, 'one.txt'), '');
    const paths = Array.from({ length: 501 }, () => join(root, 'one.txt'));
    const result = await taggedEntries(
      '蓝色',
      { platform: 'darwin', run: finding(paths).run, entries: CONTEXT },
      NEVER,
    );
    expect([result.entries.length, result.isTruncated]).toEqual([500, true]);
  });

  test('不是 Mac：这台电脑的后台还不会，回 UNAVAILABLE', async () => {
    const attempt = taggedEntries(
      '红色',
      { platform: 'linux', run: finding([]).run, entries: CONTEXT },
      NEVER,
    );
    expect(await codeOf(attempt)).toBe('UNAVAILABLE');
  });
});
