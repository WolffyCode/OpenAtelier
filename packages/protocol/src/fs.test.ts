import { describe, expect, test } from 'vitest';
import {
  FS_CREATE_TEXT_MAX_LENGTH,
  FS_FIND_MAX,
  FS_ICONS_MAX,
  FS_PAGE_MAX,
  FS_SUGGEST_MAX,
  fsContract,
} from './fs.ts';

const {
  list,
  stat,
  places,
  tagged,
  icons,
  read,
  findFiles,
  suggest,
  mkdir,
  createFile,
  move,
  copy,
  trash,
  reveal,
} = fsContract.methods;
const { watchDir } = fsContract.topics;

// 同一套形状在两种系统上都成立：路径、面包屑、上一级、常用位置都由 host 按自己的系统算好
const PLATFORMS = {
  macOS: {
    directory: '/srv/work/Projects',
    child: '/srv/work/Projects/app',
    segments: [
      { label: 'Macintosh HD', path: '/' },
      { label: 'srv', path: '/srv' },
      { label: 'work', path: '/srv/work' },
      { label: 'Projects', path: '/srv/work/Projects' },
    ],
    parent: '/srv/work',
    root: { path: '/', segments: [{ label: 'Macintosh HD', path: '/' }] },
    places: {
      favorites: [
        { label: '应用程序', path: '/Applications', kind: 'applications' },
        { label: '桌面', path: '/srv/work/Desktop', kind: 'desktop' },
        { label: 'Developer', path: '/srv/work/Developer', kind: 'folder' },
      ],
      locations: [
        {
          label: 'iCloud 云盘',
          path: '/srv/work/Library/Mobile Documents/com~apple~CloudDocs',
          kind: 'cloud',
        },
        { label: 'Backup', path: '/mnt/Backup', kind: 'volume' },
      ],
      tags: [
        { name: '红色', color: 'red' },
        { name: '工作', color: 'none' },
      ],
      known: { home: '/srv/work', desktop: '/srv/work/Desktop', documents: null, downloads: null },
    },
  },
  Windows: {
    directory: 'C:\\Work\\me\\Projects',
    child: 'C:\\Work\\me\\Projects\\app',
    segments: [
      { label: 'C:', path: 'C:\\' },
      { label: 'Work', path: 'C:\\Work' },
      { label: 'me', path: 'C:\\Work\\me' },
      { label: 'Projects', path: 'C:\\Work\\me\\Projects' },
    ],
    parent: 'C:\\Work\\me',
    root: { path: 'D:\\', segments: [{ label: 'D:', path: 'D:\\' }] },
    places: {
      favorites: [
        { label: 'me', path: 'C:\\Work\\me', kind: 'home' },
        { label: 'Projects', path: 'C:\\Work\\me\\Projects', kind: 'folder' },
      ],
      locations: [
        { label: '本地磁盘 (C:)', path: 'C:\\', kind: 'drive' },
        { label: 'Data (D:)', path: 'D:\\', kind: 'drive' },
      ],
      tags: [],
      known: {
        home: 'C:\\Work\\me',
        desktop: 'C:\\Work\\me\\Desktop',
        documents: 'C:\\Work\\me\\Documents',
        downloads: null,
      },
    },
  },
} as const;

describe.each(Object.entries(PLATFORMS))('fs 的形状在 %s 上成立', (_name, platform) => {
  const entry = {
    name: 'app',
    path: platform.child,
    kind: 'dir',
    hidden: false,
    readable: true,
  };

  test('列目录：面包屑从根到这一级，上一级由 host 给；根目录的上一级是 null', () => {
    const page = {
      path: platform.directory,
      segments: platform.segments,
      parent: platform.parent,
      entries: [entry],
      nextCursor: 'opaque-1',
      total: null,
      hiddenCount: null,
    };
    expect(list.output.parse(page)).toEqual(page);
    const root = {
      ...platform.root,
      parent: null,
      entries: [],
      nextCursor: null,
      total: 0,
      hiddenCount: 0,
    };
    expect(list.output.parse(root)).toEqual(root);
  });

  test('左栏：个人收藏、位置、标签，和主目录、桌面、文稿、下载的路径（没有的是 null）', () => {
    expect(places.output.parse(platform.places)).toEqual(platform.places);
    const withoutKnown = { ...platform.places, known: undefined };
    expect(places.output.safeParse(withoutKnown).success).toBe(false);
  });

  test('带某个标签的项：同一种项，写明截断了没有；标签名不能是空的（需求 0060）', () => {
    expect(tagged.input.parse({ tag: '红色' })).toEqual({ tag: '红色' });
    expect(tagged.input.safeParse({ tag: '' }).success).toBe(false);
    const result = { entries: [entry], isTruncated: false };
    expect(tagged.output.parse(result)).toEqual(result);
  });

  test('看一项、建文件夹、推送用同一种项', () => {
    expect(stat.input.parse({ path: platform.child })).toEqual({ path: platform.child });
    expect(mkdir.input.parse({ parent: platform.directory, name: 'new' })).toEqual({
      parent: platform.directory,
      name: 'new',
    });
    expect(mkdir.output.parse(entry)).toEqual(entry);
    expect(watchDir.event.parse({ kind: 'remove', path: platform.child })).toEqual({
      kind: 'remove',
      path: platform.child,
    });
  });
});

describe('fs.list', () => {
  test('入参：分页、排序、隐藏文件、按种类和扩展名过滤；页长 1～1000', () => {
    const input = {
      path: '/tmp',
      cursor: 'opaque-1',
      limit: FS_PAGE_MAX,
      sort: { by: 'mtime', dir: 'desc' },
      showHidden: true,
      filter: { kinds: ['file'], extensions: ['png', 'JPG'], query: 'shot' },
    };
    expect(list.input.parse(input)).toEqual(input);
    expect(list.input.parse({ path: '/tmp' })).toEqual({ path: '/tmp' });
    for (const bad of [
      { path: '' },
      { path: '/tmp', limit: 0 },
      { path: '/tmp', limit: FS_PAGE_MAX + 1 },
      { path: '/tmp', sort: { by: 'color', dir: 'asc' } },
      { path: '/tmp', filter: { kinds: [] } },
      { path: '/tmp', filter: { kinds: ['symlink'] } },
    ]) {
      expect({ bad, isValid: list.input.safeParse(bad).success }).toEqual({ bad, isValid: false });
    }
  });

  test('每种项：符号链接带指向（悬空、成环照样列出），没权限的 readable 为假，大小和时间可以没有', () => {
    const entries = [
      {
        name: 'a.txt',
        path: '/t/a.txt',
        kind: 'file',
        size: 3,
        mtime: '2026-12-05T00:00:00.000Z',
        hidden: false,
        readable: true,
      },
      { name: '.env', path: '/t/.env', kind: 'file', hidden: true, readable: true },
      { name: 'Xcode.app', path: '/t/Xcode.app', kind: 'package', hidden: false, readable: true },
      {
        name: 'dangling',
        path: '/t/dangling',
        kind: 'symlink',
        linkTarget: { kind: 'missing' },
        hidden: false,
        readable: true,
      },
      {
        name: 'loop',
        path: '/t/loop',
        kind: 'symlink',
        linkTarget: { kind: 'loop' },
        hidden: false,
        readable: true,
      },
      { name: 'secret', path: '/t/secret', kind: 'dir', hidden: false, readable: false },
      { name: 'fifo', path: '/t/fifo', kind: 'other', hidden: false, readable: true },
    ];
    const page = {
      path: '/t',
      segments: [{ label: 't', path: '/t' }],
      parent: '/',
      entries,
      nextCursor: null,
      total: 7,
      hiddenCount: 2,
    };
    expect(list.output.parse(page)).toEqual(page);
    const badEntries = [
      { ...entries[0], kind: 'device' },
      { ...entries[3], linkTarget: { kind: 'socket' } },
      { ...entries[0], size: -1 },
      { ...entries[0], readable: undefined },
    ];
    for (const bad of badEntries) {
      const isValid = list.output.safeParse({ ...page, entries: [bad] }).success;
      expect({ bad, isValid }).toEqual({ bad, isValid: false });
    }
  });

  test('页：面包屑至少一段，游标不能是空串，总数和隐藏数没读完时为 null、不能是负数', () => {
    const page = {
      path: '/t',
      segments: [{ label: 't', path: '/t' }],
      parent: '/',
      entries: [],
      nextCursor: null,
      total: null,
      hiddenCount: null,
    };
    expect(list.output.parse(page)).toEqual(page);
    expect(list.output.safeParse({ ...page, segments: [] }).success).toBe(false);
    expect(list.output.safeParse({ ...page, nextCursor: '' }).success).toBe(false);
    expect(list.output.safeParse({ ...page, total: -1 }).success).toBe(false);
    expect(list.output.safeParse({ ...page, hiddenCount: -1 }).success).toBe(false);
    const { hiddenCount: _hiddenCount, ...withoutHiddenCount } = page;
    expect(list.output.safeParse(withoutHiddenCount).success).toBe(false);
  });
});

describe('fs 的其他方法和话题', () => {
  test('看一项：符号链接带目标', () => {
    const link = {
      name: 'l',
      path: '/t/l',
      kind: 'symlink',
      linkTarget: { kind: 'dir' },
      hidden: false,
      readable: true,
    };
    const target = { name: 'real', path: '/t/real', kind: 'dir', hidden: false, readable: true };
    expect(stat.output.parse({ ...link, target })).toEqual({ ...link, target });
  });

  test('建议：只给打的字时其余照默认；条目带命中位置；条数 1～100', () => {
    expect(suggest.input.parse({ input: '~/Dev' })).toEqual({ input: '~/Dev' });
    expect(
      suggest.input.parse({ input: 'proj', kinds: ['dir', 'file'], limit: FS_SUGGEST_MAX }),
    ).toEqual({
      input: 'proj',
      kinds: ['dir', 'file'],
      limit: FS_SUGGEST_MAX,
    });
    expect(suggest.input.safeParse({ input: 'x', limit: FS_SUGGEST_MAX + 1 }).success).toBe(false);
    expect(suggest.input.safeParse({ input: 'x', kinds: [] }).success).toBe(false);
    const items = [{ path: '/srv/work/Projects', label: 'Projects', kind: 'dir', hits: [0, 1, 2] }];
    expect(suggest.output.parse({ items })).toEqual({ items });
    expect(suggest.output.safeParse({ items: [{ ...items[0], hits: [-1] }] }).success).toBe(false);
  });

  test('建文件夹要求特权；读的方法和话题都是 read', () => {
    expect(mkdir.risk).toBe('privileged');
    for (const spec of [list, stat, places, tagged, icons, read, findFiles, suggest]) {
      expect(spec.risk).toBe('read');
    }
    expect(mkdir.input.safeParse({ parent: '/t', name: '' }).success).toBe(false);
  });

  test('建文件、挪、拷要求特权，移到废纸篓是会丢东西的；名字都不能是空的（需求 0046）', () => {
    for (const spec of [createFile, move, copy]) {
      expect(spec.risk).toBe('privileged');
    }
    expect(trash.risk).toBe('destructive');
    expect(createFile.input.parse({ parent: '/t', name: 'a.md' })).toEqual({
      parent: '/t',
      name: 'a.md',
    });
    expect(createFile.input.safeParse({ parent: '/t', name: '' }).success).toBe(false);
    // 带文字、重名换名（需求 0160）；不许替换，文字有上限
    const withText = { parent: '/t', name: 'a.md', text: '# 标题', onConflict: 'keepBoth' };
    expect(createFile.input.parse(withText)).toEqual(withText);
    expect(createFile.input.safeParse({ ...withText, onConflict: 'replace' }).success).toBe(false);
    const tooLong = 'x'.repeat(FS_CREATE_TEXT_MAX_LENGTH + 1);
    expect(createFile.input.safeParse({ ...withText, text: tooLong }).success).toBe(false);
    expect(trash.input.parse({ path: '/t/a' })).toEqual({ path: '/t/a' });
    expect(trash.input.safeParse({ path: '' }).success).toBe(false);
  });

  test('删东西只有移到废纸篓：没有直接删掉、找不回来的方法（需求 0071）', () => {
    expect(Object.keys(fsContract.methods)).not.toContain('remove');
  });

  test('图标：一批 1～200 项，两档大小；去重后的图和每一项用第几张，给不出的是 null（需求 0070）', () => {
    const paths = ['/t/a.md', '/t/b.md', '/t/gone'];
    expect(icons.input.parse({ paths, size: 'small' })).toEqual({ paths, size: 'small' });
    expect(icons.input.safeParse({ paths: [], size: 'small' }).success).toBe(false);
    const tooMany = Array.from({ length: FS_ICONS_MAX + 1 }, (_unused, index) => `/t/${index}`);
    expect(icons.input.safeParse({ paths: tooMany, size: 'large' }).success).toBe(false);
    expect(icons.input.safeParse({ paths, size: 'huge' }).success).toBe(false);
    const result = { images: ['iVBORw0KGgo='], icons: [0, 0, null] };
    expect(icons.output.parse(result)).toEqual(result);
    expect(icons.output.safeParse({ images: [''], icons: [0] }).success).toBe(false);
    expect(icons.output.safeParse({ images: ['iVBORw0KGgo='], icons: [-1] }).success).toBe(false);
  });

  test('读文件：文本给文字和是否截断，二进制只给大小和修改时间（需求 0072）', () => {
    expect(read.input.parse({ path: '/t/a.md' })).toEqual({ path: '/t/a.md' });
    expect(read.input.safeParse({ path: '' }).success).toBe(false);
    const mtime = '2026-12-01T00:00:00.000Z';
    const text = { kind: 'text', text: '# 标题', isTruncated: false, size: 8, mtime };
    expect(read.output.parse(text)).toEqual(text);
    const binary = { kind: 'binary', size: 2048, mtime };
    expect(read.output.parse(binary)).toEqual(binary);
    expect(read.output.safeParse({ kind: 'binary', size: -1, mtime }).success).toBe(false);
    expect(read.output.safeParse({ kind: 'image', size: 1, mtime }).success).toBe(false);
  });

  test('按名字找：查询不能空，条数 1～500；每条带各级和名字里命中的位置（需求 0076）', () => {
    const input = {
      root: '/t',
      query: 'fpm',
      kinds: ['file'],
      isContiguous: true,
      limit: FS_FIND_MAX,
    };
    expect(findFiles.input.parse(input)).toEqual(input);
    expect(findFiles.input.safeParse({ root: '/t', query: '' }).success).toBe(false);
    expect(
      findFiles.input.safeParse({ root: '/t', query: 'a', limit: FS_FIND_MAX + 1 }).success,
    ).toBe(false);
    const item = {
      path: '/t/src/a.ts',
      kind: 'file',
      segments: [
        { label: 'src', path: '/t/src' },
        { label: 'a.ts', path: '/t/src/a.ts' },
      ],
      hits: [0],
    };
    expect(findFiles.output.parse({ items: [item], isTruncated: false })).toEqual({
      items: [item],
      isTruncated: false,
    });
    expect(
      findFiles.output.safeParse({ items: [{ ...item, segments: [] }], isTruncated: false })
        .success,
    ).toBe(false);
  });

  test('在文件管理器里显示一项：不改东西', () => {
    expect(reveal.risk).toBe('safe');
    expect(reveal.input.parse({ path: '/t/a' })).toEqual({ path: '/t/a' });
  });

  test('挪和拷：给来源、去哪个目录、叫什么；重名时怎么办可以不给，只认 fail、keepBoth、replace', () => {
    const plain = { source: '/t/a.md', parent: '/u', name: 'b.md' };
    for (const spec of [move, copy]) {
      expect(spec.input.parse(plain)).toEqual(plain);
      for (const onConflict of ['fail', 'keepBoth', 'replace']) {
        expect(spec.input.parse({ ...plain, onConflict })).toEqual({ ...plain, onConflict });
      }
      expect(spec.input.safeParse({ ...plain, onConflict: 'merge' }).success).toBe(false);
      expect(spec.input.safeParse({ ...plain, name: '' }).success).toBe(false);
    }
  });

  test('目录推送：新增或变了、不在了、整个重来；host 编号', () => {
    const entry = { name: 'n', path: '/t/n', kind: 'file', hidden: false, readable: true };
    for (const event of [
      { kind: 'upsert', entry },
      { kind: 'remove', path: '/t/n' },
      { kind: 'reset' },
    ]) {
      expect(watchDir.event.parse(event)).toEqual(event);
    }
    expect(watchDir.event.safeParse({ kind: 'rename', path: '/t/n' }).success).toBe(false);
    expect(watchDir.sequence).toBe('host');
    expect(watchDir.args.parse({ path: '/t' })).toEqual({ path: '/t' });
  });
});
