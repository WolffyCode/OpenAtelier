import * as nodeFs from 'node:fs/promises';
import { mkdir, mkdtemp, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, posix, win32 } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { codeOf } from './fs-testing.ts';
import type { FileSystem } from './directory-snapshot.ts';
import { makeDirectory, statPath, type PathEntryContext } from './path-entries.ts';
import { placesOf } from './places.ts';

const roots: string[] = [];
const CONTEXT: PathEntryContext = { fileSystem: nodeFs, rules: { path: posix }, hasPackages: true };

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function temporaryRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'openatelier-fs-entries-'));
  roots.push(root);
  return root;
}

describe('stat', () => {
  test('给出这一项；符号链接再给出它指向的那一项', async () => {
    const root = await temporaryRoot();
    await writeFile(join(root, 'note.md'), 'hello');
    await symlink(join(root, 'note.md'), join(root, 'link'));
    const file = await statPath(join(root, 'note.md'), CONTEXT);
    expect(file).toMatchObject({
      name: 'note.md',
      kind: 'file',
      size: 5,
      hidden: false,
      readable: true,
    });
    expect(file).not.toHaveProperty('target');
    const link = await statPath(join(root, 'link'), CONTEXT);
    expect(link).toMatchObject({ name: 'link', kind: 'symlink', linkTarget: { kind: 'file' } });
    expect(link.target).toMatchObject({ name: 'note.md', kind: 'file', size: 5 });
  });

  test('悬空的链接只给它自己；不存在回 NOT_FOUND，相对路径回 INVALID_INPUT', async () => {
    const root = await temporaryRoot();
    await symlink(join(root, 'gone'), join(root, 'dangling'));
    const dangling = await statPath(join(root, 'dangling'), CONTEXT);
    expect(dangling).toMatchObject({
      kind: 'symlink',
      linkTarget: { kind: 'missing' },
      readable: false,
    });
    expect(dangling).not.toHaveProperty('target');
    expect(await codeOf(statPath(join(root, 'nope'), CONTEXT))).toBe('NOT_FOUND');
    expect(await codeOf(statPath('nope', CONTEXT))).toBe('INVALID_INPUT');
  });
});

describe('mkdir', () => {
  test('建好后返回它的那一项，盘上真的有', async () => {
    const root = await temporaryRoot();
    const created = await makeDirectory({ parent: root, name: '新 文件夹' }, CONTEXT);
    expect(created).toMatchObject({
      name: '新 文件夹',
      path: join(root, '新 文件夹'),
      kind: 'dir',
    });
    expect((await stat(join(root, '新 文件夹'))).isDirectory()).toBe(true);
  });

  test('重名 CONFLICT；名字不合法 INVALID_INPUT；上一级不存在、是文件 NOT_FOUND', async () => {
    const root = await temporaryRoot();
    await mkdir(join(root, 'taken'));
    await writeFile(join(root, 'file'), '');
    expect(await codeOf(makeDirectory({ parent: root, name: 'taken' }, CONTEXT))).toBe('CONFLICT');
    for (const name of ['', '  ', '.', '..', 'a/b', 'a\\b', 'a:b']) {
      expect(await codeOf(makeDirectory({ parent: root, name }, CONTEXT))).toBe('INVALID_INPUT');
    }
    expect(await codeOf(makeDirectory({ parent: join(root, 'nope'), name: 'x' }, CONTEXT))).toBe(
      'NOT_FOUND',
    );
    expect(await codeOf(makeDirectory({ parent: join(root, 'file'), name: 'x' }, CONTEXT))).toBe(
      'NOT_FOUND',
    );
  });
});

describe('places', () => {
  test('个人收藏：主目录、桌面、文稿、下载和常用的开发目录，存在的才列；名字照访达的中文叫法', async () => {
    const home = await temporaryRoot();
    await mkdir(join(home, 'Desktop'));
    await mkdir(join(home, 'Downloads'));
    await mkdir(join(home, 'Developer'));
    // 同名的文件不算
    await writeFile(join(home, 'Projects'), '');
    const places = await placesOf({ platform: 'darwin', path: posix, home, fileSystem: nodeFs });
    expect(places.favorites).toEqual([
      { label: posix.basename(home), path: home, kind: 'home' },
      { label: '桌面', path: join(home, 'Desktop'), kind: 'desktop' },
      { label: '下载', path: join(home, 'Downloads'), kind: 'downloads' },
      { label: 'Developer', path: join(home, 'Developer'), kind: 'folder' },
    ]);
  });

  test('Mac 上读得到访达侧栏：个人收藏就是它那份，照它的顺序和名字，只列存在的文件夹，种类按路径认', async () => {
    const home = await temporaryRoot();
    await mkdir(join(home, 'Downloads'));
    await mkdir(join(home, 'Work'));
    await writeFile(join(home, 'notes.txt'), '');
    const readFinderSidebar = async () => ({
      favorites: [
        { name: '工作', path: join(home, 'Work') },
        { name: '下载', path: join(home, 'Downloads') },
        { name: '笔记', path: join(home, 'notes.txt') },
        { name: '不在了', path: join(home, 'Gone') },
      ],
      specials: [],
      tags: [],
    });
    const places = await placesOf({
      platform: 'darwin',
      path: posix,
      home,
      fileSystem: nodeFs,
      readFinderSidebar,
    });
    expect(places.favorites).toEqual([
      { label: '工作', path: join(home, 'Work'), kind: 'folder' },
      { label: '下载', path: join(home, 'Downloads'), kind: 'downloads' },
    ]);
  });

  test('读不到访达侧栏：个人收藏退回原来那份；主目录、桌面、文稿、下载另给，跟个人收藏里有没有无关', async () => {
    const home = await temporaryRoot();
    await mkdir(join(home, 'Desktop'));
    const places = await placesOf({
      platform: 'darwin',
      path: posix,
      home,
      fileSystem: nodeFs,
      readFinderSidebar: async () => undefined,
    });
    expect(places.favorites.map((place) => place.kind)).toEqual(['home', 'desktop']);
    expect(places.known).toEqual({
      home,
      desktop: join(home, 'Desktop'),
      documents: null,
      downloads: null,
    });
    expect(places.tags).toEqual([]);
  });

  test('位置：访达侧栏里有 iCloud 云盘、本机有那个目录时列在最前；云盘提供方跟在盘后面', async () => {
    const home = await temporaryRoot();
    const iCloud = join(home, 'Library', 'Mobile Documents', 'com~apple~CloudDocs');
    await mkdir(iCloud, { recursive: true });
    await mkdir(join(home, 'Library', 'CloudStorage', 'Dropbox'), { recursive: true });
    const sidebar = { favorites: [], specials: ['IsICloudDrive', 'IsTrash'], tags: [] };
    const places = await placesOf({
      platform: 'darwin',
      path: posix,
      home,
      fileSystem: nodeFs,
      readFinderSidebar: async () => sidebar,
    });
    expect(places.locations[0]).toEqual({ label: 'iCloud 云盘', path: iCloud, kind: 'cloud' });
    expect(places.locations[1]).toMatchObject({ path: '/', kind: 'volume' });
    expect(places.locations.at(-1)).toEqual({
      label: 'Dropbox',
      path: join(home, 'Library', 'CloudStorage', 'Dropbox'),
      kind: 'cloud',
    });
    expect(places.locations.some((place) => place.path.endsWith('.Trash'))).toBe(false);
    const withoutICloud = await placesOf({
      platform: 'darwin',
      path: posix,
      home,
      fileSystem: nodeFs,
      readFinderSidebar: async () => ({ ...sidebar, specials: [] }),
    });
    expect(withoutICloud.locations.some((place) => place.path === iCloud)).toBe(false);
  });

  test('标签照访达侧栏的顺序，颜色按系统标签的编号；没有编号的是无色', async () => {
    const home = await temporaryRoot();
    const places = await placesOf({
      platform: 'darwin',
      path: posix,
      home,
      fileSystem: nodeFs,
      readFinderSidebar: async () => ({
        favorites: [],
        specials: [],
        tags: [
          { name: '红色', labelIndex: 6 },
          { name: '灰色', labelIndex: 1 },
          { name: '工作', labelIndex: null },
        ],
      }),
    });
    expect(places.tags).toEqual([
      { name: '红色', color: 'red' },
      { name: '灰色', color: 'gray' },
      { name: '工作', color: 'none' },
    ]);
  });

  test('macOS 的磁盘：启动盘写成它的名字、路径是 /，在最前；/Volumes 下的别的盘跟在后面', async () => {
    const home = await temporaryRoot();
    const places = await placesOf({ platform: 'darwin', path: posix, home, fileSystem: nodeFs });
    const [boot, ...others] = places.locations;
    expect(boot).toMatchObject({ path: '/', kind: 'volume' });
    expect(boot?.label).not.toBe('/');
    expect(
      others.every((place) => place.path.startsWith('/Volumes/') && place.label !== boot?.label),
    ).toBe(true);
  });

  test('Windows：磁盘是存在的盘符，从 A 到 Z；文稿照资源管理器叫文档', async () => {
    const home = 'C:\\Work\\me';
    const present = new Set([
      'C:\\',
      'D:\\',
      home,
      win32.join(home, 'Documents'),
      win32.join(home, 'Projects'),
    ]);
    const fakeDrives: FileSystem = {
      ...nodeFs,
      async stat(path) {
        if (present.has(path)) {
          return nodeFs.stat(tmpdir());
        }
        throw Object.assign(new Error('不存在'), { code: 'ENOENT' });
      },
    };
    const places = await placesOf({
      platform: 'win32',
      path: win32,
      home,
      fileSystem: fakeDrives,
    });
    expect(places.locations).toEqual([
      { label: 'C:', path: 'C:\\', kind: 'drive' },
      { label: 'D:', path: 'D:\\', kind: 'drive' },
    ]);
    expect(places.favorites).toEqual([
      { label: 'me', path: home, kind: 'home' },
      { label: '文档', path: win32.join(home, 'Documents'), kind: 'documents' },
      { label: 'Projects', path: win32.join(home, 'Projects'), kind: 'folder' },
    ]);
  });
});
