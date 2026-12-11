// 文件服务的 host 契约测试（需求 0031）：经协议帧调 fs 的每个方法和话题，真实进程、进程内各跑一遍，
// 在临时的主目录里摆好目录树再核对。翻页时目录变了、缓存过期、超时、取消时停下读盘、几个请求共用一次读这些
// 要卡住读盘或推进时钟的细节，由 host-core 里 fs/ 的单测验。
import {
  chmod,
  mkdir,
  readdir,
  realpath,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import {
  fsContract,
  fsEntrySchema,
  fsFileContentSchema,
  fsFoundItemSchema,
  fsPageSchema,
  fsStatSchema,
  fsSuggestionSchema,
  fsWatchEventSchema,
  placeSchema,
  z,
  type FsPage,
} from '@openatelier/sdk';
import { fillDirectory, frameOf } from '@openatelier/testkit/node';
import { afterAll, beforeAll, describe, expect, onTestFinished, test } from 'vitest';
import {
  startExampleHostInProcess,
  startExampleHostProcess,
  type ExampleHost,
} from './testing/example-hosts.ts';
import { connectFs, errorCodeOf, outputOf, type FsConnection } from './testing/fs-connection.ts';
import { makeTrashableDirectory } from './testing/trashable-directory.ts';

// 起真实进程要几百毫秒，机器忙时更久
const HOST_START_TIMEOUT_MS = 30_000;
// 建一万个文件在忙的机器上要几秒
const BIG_DIRECTORY_TIMEOUT_MS = 60_000;
const LOCKED = 0o000;
// 盘上的变化经系统的监听送来、攒一小会儿才推出去或进文件清单；刚开的监听还没生效时要等开监听 500 毫秒后的
// 对账补上（WATCH_CATCH_UP_MS）。都是等状态，机器忙时计时器和读盘都会晚好几秒
const WATCH_TIMEOUT_MS = 10_000;
const UNLOCKED = 0o755;

const placesSchema = z.object({ favorites: z.array(placeSchema), locations: z.array(placeSchema) });
const suggestionsSchema = z.object({ items: z.array(fsSuggestionSchema) });

const HOSTS: readonly [string, () => Promise<ExampleHost>][] = [
  ['真实进程', startExampleHostProcess],
  ['进程内', () => startExampleHostInProcess()],
];

function namesOf(page: FsPage): string[] {
  return page.entries.map((entry) => entry.name);
}

/** 两个文件夹、四个文件（大小、修改时间各不同）、一个应用包、两个隐藏项。 */
async function sampleDirectory(directory: string): Promise<void> {
  await mkdir(join(directory, 'Zeta'), { recursive: true });
  await mkdir(join(directory, 'alpha'));
  await mkdir(join(directory, '.config'));
  await mkdir(join(directory, 'Tool.app'));
  await writeFile(join(directory, '.hidden'), '');
  const files = [
    ['b.md', '12345', 3],
    ['A.TXT', '1', 1],
    ['c10.txt', '123', 2],
    ['c9.txt', '12', 4],
  ] as const;
  for (const [name, content, minutes] of files) {
    await writeFile(join(directory, name), content);
    const at = new Date(Date.UTC(2026, 0, 1, 0, minutes));
    await utimes(join(directory, name), at, at);
  }
}

describe.each(HOSTS)('文件服务（%s）', (_label, startHost) => {
  let host: ExampleHost;
  let fs: FsConnection;

  beforeAll(async () => {
    host = await startHost();
    fs = await connectFs(host);
  }, HOST_START_TIMEOUT_MS);

  afterAll(async () => {
    fs.client.close();
    await host.stop();
  });

  async function list(input: Record<string, unknown>): Promise<FsPage> {
    return outputOf(await fs.request('list', input), fsPageSchema);
  }

  test('welcome 里有 fs 服务，可用', async () => {
    const other = await connectFs(host);
    const welcome = other.client.frames.find((frame) => frame.t === 'welcome');
    other.client.close();
    expect(welcome?.t === 'welcome' && welcome.services.fs).toEqual({
      state: 'online',
      version: fsContract.version,
    });
  });

  test('list 分页读完：每项一次，total 对，最后一页没有游标；面包屑和上一级由 host 给', async () => {
    const directory = join(host.userHome, 'paged');
    await fillDirectory(directory, 450);
    const names: string[] = [];
    let cursor: string | undefined;
    let pages = 0;
    do {
      const page = await list({ path: directory, cursor });
      expect(page).toMatchObject({ total: 450, hiddenCount: 0, parent: host.userHome });
      expect(page.segments.at(-1)).toEqual({ label: 'paged', path: directory });
      names.push(...namesOf(page));
      cursor = page.nextCursor ?? undefined;
      pages += 1;
    } while (cursor !== undefined);
    expect(pages).toBe(3);
    expect(names).toEqual(Array.from({ length: 450 }, (_, index) => `file-${index}.txt`));
  });

  test('list 排序：默认按名字（不分大小写、数字按数值），文件夹在前，应用包算文件；按大小、修改时间也对', async () => {
    const directory = join(host.userHome, 'sorted');
    await sampleDirectory(directory);
    expect(namesOf(await list({ path: directory }))).toEqual([
      'alpha',
      'Zeta',
      'A.TXT',
      'b.md',
      'c9.txt',
      'c10.txt',
      'Tool.app',
    ]);
    const bySize = await list({ path: directory, sort: { by: 'size', dir: 'desc' } });
    expect(namesOf(bySize).slice(2, 6)).toEqual(['b.md', 'c10.txt', 'c9.txt', 'A.TXT']);
    const byTime = await list({ path: directory, sort: { by: 'mtime', dir: 'asc' } });
    expect(namesOf(byTime).slice(2, 6)).toEqual(['A.TXT', 'c10.txt', 'b.md', 'c9.txt']);
    const tool = (await list({ path: directory })).entries.find(
      (entry) => entry.name === 'Tool.app',
    );
    expect(tool?.kind).toBe(process.platform === 'darwin' ? 'package' : 'dir');
  });

  test('list 隐藏项：默认不列、hiddenCount 数出几个；showHidden 时列出来带 hidden: true，hiddenCount 为 0', async () => {
    const directory = join(host.userHome, 'hidden');
    await sampleDirectory(directory);
    const hiding = await list({ path: directory });
    expect(namesOf(hiding)).not.toContain('.hidden');
    expect(hiding.hiddenCount).toBe(2);
    const showing = await list({ path: directory, showHidden: true });
    expect(showing.hiddenCount).toBe(0);
    expect(showing.total).toBe((hiding.total ?? 0) + 2);
    expect(showing.entries.find((entry) => entry.name === '.config')).toMatchObject({
      kind: 'dir',
      hidden: true,
    });
  });

  test('list 过滤：只要目录、按扩展名（不分大小写）、按名字包含，几项同时满足', async () => {
    const directory = join(host.userHome, 'filtered');
    await sampleDirectory(directory);
    const folders = await list({ path: directory, filter: { kinds: ['dir'] } });
    expect(namesOf(folders)).toEqual(['alpha', 'Zeta']);
    const texts = await list({ path: directory, filter: { kinds: ['file'], extensions: ['TXT'] } });
    expect(namesOf(texts)).toEqual(['A.TXT', 'c9.txt', 'c10.txt']);
    const named = await list({ path: directory, filter: { extensions: ['txt'], query: 'C1' } });
    expect(namesOf(named)).toEqual(['c10.txt']);
  });

  test('list 符号链接：指向目录、文件、悬空、成环都照样列出，写明指向什么；指向目录的算文件夹', async () => {
    const directory = join(host.userHome, 'links');
    await mkdir(join(directory, 'real-folder'), { recursive: true });
    await writeFile(join(directory, 'real.txt'), '');
    await symlink(join(directory, 'real-folder'), join(directory, 'to-folder'));
    await symlink(join(directory, 'real.txt'), join(directory, 'to-file'));
    await symlink(join(directory, 'nowhere'), join(directory, 'dangling'));
    await symlink(join(directory, 'loop-b'), join(directory, 'loop-a'));
    await symlink(join(directory, 'loop-a'), join(directory, 'loop-b'));
    const page = await list({ path: directory });
    const targets = Object.fromEntries(
      page.entries.map((entry) => [entry.name, entry.linkTarget?.kind ?? entry.kind]),
    );
    expect(targets).toEqual({
      'real-folder': 'dir',
      'to-folder': 'dir',
      dangling: 'missing',
      'loop-a': 'loop',
      'loop-b': 'loop',
      'real.txt': 'file',
      'to-file': 'file',
    });
    expect(page.entries.filter((entry) => entry.kind === 'symlink')).toHaveLength(5);
    const folders = await list({ path: directory, filter: { kinds: ['dir'] } });
    expect(namesOf(folders)).toEqual(['real-folder', 'to-folder']);
  });

  test('list 没权限：读不了的项 readable: false、整页照常；目录本身读不了回 PERMISSION_DENIED', async () => {
    const directory = join(host.userHome, 'permissions');
    const locked = join(directory, 'locked');
    await mkdir(locked, { recursive: true });
    await writeFile(join(directory, 'open.txt'), 'x');
    await chmod(locked, LOCKED);
    try {
      const page = await list({ path: directory });
      expect(page.entries.map((entry) => [entry.name, entry.readable])).toEqual([
        ['locked', false],
        ['open.txt', true],
      ]);
      expect(errorCodeOf(await fs.request('list', { path: locked }))).toBe('PERMISSION_DENIED');
    } finally {
      await chmod(locked, UNLOCKED);
    }
  });

  test('list 的错误：不存在、是文件 NOT_FOUND，相对路径 INVALID_INPUT，坏游标 INVALID_INPUT', async () => {
    await writeFile(join(host.userHome, 'plain.txt'), '');
    expect(errorCodeOf(await fs.request('list', { path: join(host.userHome, 'nope') }))).toBe(
      'NOT_FOUND',
    );
    expect(errorCodeOf(await fs.request('list', { path: join(host.userHome, 'plain.txt') }))).toBe(
      'NOT_FOUND',
    );
    expect(errorCodeOf(await fs.request('list', { path: 'relative' }))).toBe('INVALID_INPUT');
    expect(errorCodeOf(await fs.request('list', { path: host.userHome, cursor: 'x' }))).toBe(
      'INVALID_INPUT',
    );
  });

  test('内部引擎的数据目录不出现在结果里', async () => {
    await mkdir(join(host.home, 'engine'), { recursive: true });
    const page = await list({ path: host.home });
    expect(namesOf(page)).not.toContain('engine');
    expect(namesOf(page)).toContain('logs');
  });

  test('stat：符号链接带上目标，悬空的不带；不存在 NOT_FOUND', async () => {
    const target = join(host.userHome, 'target.md');
    await writeFile(target, 'hello');
    await symlink(target, join(host.userHome, 'link.md'));
    await symlink(join(host.userHome, 'gone.md'), join(host.userHome, 'broken.md'));
    const linked = outputOf(
      await fs.request('stat', { path: join(host.userHome, 'link.md') }),
      fsStatSchema,
    );
    expect(linked).toMatchObject({ kind: 'symlink', linkTarget: { kind: 'file' } });
    expect(linked.target).toMatchObject({ name: 'target.md', kind: 'file', size: 5 });
    const broken = outputOf(
      await fs.request('stat', { path: join(host.userHome, 'broken.md') }),
      fsStatSchema,
    );
    expect(broken).toMatchObject({ kind: 'symlink', linkTarget: { kind: 'missing' } });
    expect(broken.target).toBeUndefined();
    expect(errorCodeOf(await fs.request('stat', { path: join(host.userHome, 'gone') }))).toBe(
      'NOT_FOUND',
    );
  });

  test('read（需求 0072）：文本给文字和大小，二进制只给大小；是目录、不存在 NOT_FOUND', async () => {
    const text = join(host.userHome, 'read-me.md');
    await writeFile(text, '# 你好\n');
    const binary = join(host.userHome, 'read-me.bin');
    await writeFile(binary, new Uint8Array([0x89, 0x00, 0x01]));
    const readText = outputOf(await fs.request('read', { path: text }), fsFileContentSchema);
    expect(readText).toMatchObject({ kind: 'text', text: '# 你好\n', isTruncated: false, size: 9 });
    const readBinary = outputOf(await fs.request('read', { path: binary }), fsFileContentSchema);
    expect(readBinary).toMatchObject({ kind: 'binary', size: 3 });
    expect(errorCodeOf(await fs.request('read', { path: host.userHome }))).toBe('NOT_FOUND');
    const missing = join(host.userHome, 'gone.md');
    expect(errorCodeOf(await fs.request('read', { path: missing }))).toBe('NOT_FOUND');
  });

  test('findFiles（需求 0076）：照 .gitignore 按名字找；之后盘上加的文件也找得到；文件夹不存在 NOT_FOUND', async () => {
    const root = join(host.userHome, 'indexed');
    await mkdir(join(root, 'src'), { recursive: true });
    await mkdir(join(root, 'dist'));
    await writeFile(join(root, '.gitignore'), 'dist/\n');
    await writeFile(join(root, 'src', 'file-picker-menu.ts'), '');
    await writeFile(join(root, 'dist', 'file-picker-menu.js'), '');
    const foundSchema = z.object({ items: z.array(fsFoundItemSchema), isTruncated: z.boolean() });
    const find = async (query: string) =>
      outputOf(await fs.request('findFiles', { root, query }), foundSchema).items.map(
        (item) => item.path,
      );
    expect(await find('fpm')).toEqual([join(root, 'src', 'file-picker-menu.ts')]);
    await writeFile(join(root, 'src', 'later.ts'), '');
    await expect
      .poll(() => find('later'), { timeout: WATCH_TIMEOUT_MS })
      .toEqual([join(root, 'src', 'later.ts')]);
    const missing = join(host.userHome, 'not-indexed');
    expect(errorCodeOf(await fs.request('findFiles', { root: missing, query: 'a' }))).toBe(
      'NOT_FOUND',
    );
  });

  test('places：个人收藏从用户的主目录开始，存在的才列，有开发目录时加上；磁盘不是空的', async () => {
    await mkdir(join(host.userHome, 'Desktop'), { recursive: true });
    await mkdir(join(host.userHome, 'Developer'), { recursive: true });
    const places = outputOf(await fs.request('places', {}), placesSchema);
    expect(places.favorites.map((place) => place.kind)).toEqual(['home', 'desktop', 'folder']);
    expect(places.favorites[0]?.path).toBe(host.userHome);
    expect(places.favorites[2]).toEqual({
      label: 'Developer',
      path: join(host.userHome, 'Developer'),
      kind: 'folder',
    });
    expect(places.locations.length).toBeGreaterThan(0);
  });

  test('suggest：按名字找时 label 写成 ~/…，hits 标出命中的字；~/ 开头按路径补全', async () => {
    await mkdir(join(host.userHome, 'Code/person/atelier-demo'), { recursive: true });
    const byName = outputOf(
      await fs.request('suggest', { input: 'atelier-demo' }),
      suggestionsSchema,
    );
    const [first] = byName.items;
    expect(first).toMatchObject({ label: '~/Code/person/atelier-demo', kind: 'dir' });
    expect(first?.hits.map((index) => first.label[index]).join('')).toBe('atelier-demo');
    const byPath = outputOf(await fs.request('suggest', { input: '~/Code/pe' }), suggestionsSchema);
    // 建议给的是解析过链接的路径（照内部引擎）；临时目录在 macOS 上经过 /var → /private/var
    expect(byPath.items[0]).toMatchObject({
      path: join(await realpath(host.userHome), 'Code/person'),
      label: '~/Code/person',
    });
  });

  test('mkdir：建好返回那一项、盘上真的有；重名 CONFLICT，名字不合法 INVALID_INPUT，上一级不存在 NOT_FOUND', async () => {
    const created = outputOf(
      await fs.request('mkdir', { parent: host.userHome, name: '新文件夹' }),
      fsEntrySchema,
    );
    expect(created).toMatchObject({ name: '新文件夹', kind: 'dir' });
    expect((await stat(join(host.userHome, '新文件夹'))).isDirectory()).toBe(true);
    const errorOf = async (parent: string, name: string): Promise<string | undefined> =>
      errorCodeOf(await fs.request('mkdir', { parent, name }));
    expect(await errorOf(host.userHome, '新文件夹')).toBe('CONFLICT');
    expect(await errorOf(host.userHome, 'a/b')).toBe('INVALID_INPUT');
    expect(await errorOf(host.userHome, '..')).toBe('INVALID_INPUT');
    expect(await errorOf(join(host.userHome, 'missing'), 'x')).toBe('NOT_FOUND');
  });

  test('改盘上的东西（需求 0046）：建空文件、改名、拷、挪，盘上真的变了；订着的目录收到推送', async () => {
    // 挪的时候选「替换」会把原来那份移进废纸篓，所以建在废纸篓所在的卷上
    const directory = await makeTrashableDirectory();
    // 几个进程同时把同名的东西移进废纸篓，系统会以「没有权限」失败（需求 0121 实测：三个进程同时移同名文件，
    // 45 次里 9 次），几个工作区同时跑这个文件就会撞上：名字带上这次独有的一截
    const stem = `定稿-${randomUUID()}`;
    onTestFinished(() => rm(directory, { recursive: true, force: true }));
    // 「替换」移进废纸篓的那份也清掉：名字独有，不会跟用户自己的东西重名
    onTestFinished(() => rm(join(homedir(), '.Trash', `${stem}.md`), { force: true }));
    await mkdir(join(directory, 'box'));
    const watch = await fs.watch(directory);
    const created = outputOf(
      await fs.request('createFile', { parent: directory, name: '草稿.md' }),
      fsEntrySchema,
    );
    expect(created).toMatchObject({ name: '草稿.md', kind: 'file', size: 0 });
    // 订阅前刚建的 box 也可能推过来（系统的监听有延迟），等到说新文件的那一条。刚订上时系统的监听可能还没生效，
    // 这一条要等订阅 500 毫秒后的对账补推，默认的 1 秒在机器忙时不够
    await expect
      .poll(() => watch.next(), { timeout: WATCH_TIMEOUT_MS })
      .toMatchObject({ t: 'sub.event', data: { kind: 'upsert', entry: { name: '草稿.md' } } });
    const draft = join(directory, '草稿.md');
    expect(
      errorCodeOf(await fs.request('createFile', { parent: directory, name: '草稿.md' })),
    ).toBe('CONFLICT');
    const renamed = outputOf(
      await fs.request('move', { source: draft, parent: directory, name: `${stem}.md` }),
      fsEntrySchema,
    );
    expect(renamed.path).toBe(join(directory, `${stem}.md`));
    const final = join(directory, `${stem}.md`);
    const box = join(directory, 'box');
    const copied = outputOf(
      await fs.request('copy', { source: final, parent: box, name: `${stem}.md` }),
      fsEntrySchema,
    );
    expect(copied.path).toBe(join(box, `${stem}.md`));
    const again = { source: final, parent: box, name: `${stem}.md` };
    expect(errorCodeOf(await fs.request('copy', again))).toBe('CONFLICT');
    const kept = outputOf(
      await fs.request('copy', { ...again, onConflict: 'keepBoth' }),
      fsEntrySchema,
    );
    expect(kept.name).toBe(`${stem} 2.md`);
    outputOf(await fs.request('move', { ...again, onConflict: 'replace' }), fsEntrySchema);
    expect((await readdir(directory)).toSorted()).toEqual(['box']);
    expect((await readdir(box)).toSorted()).toEqual([`${stem} 2.md`, `${stem}.md`]);
  });

  test('没有直接删（需求 0071）：调 remove 回「没有这个方法」，盘上不动', async () => {
    const box = join(host.userHome, 'kept', 'box');
    await mkdir(box, { recursive: true });
    expect(errorCodeOf(await fs.request('remove', { path: box }))).toBe('NOT_FOUND');
    expect(await readdir(join(host.userHome, 'kept'))).toEqual(['box']);
  });

  test('不许动的目录：主目录、host 的数据目录、盘的根目录挪不走、进不了废纸篓；显示不存在的回 NOT_FOUND', async () => {
    for (const path of [host.userHome, host.home, '/']) {
      expect(errorCodeOf(await fs.request('trash', { path }))).toBe('INVALID_INPUT');
    }
    // 能显示的不在这里验：真跑会在这台电脑上弹出访达窗口（命令怎么拼在 host-core 的 reveal.test.ts）
    const missing = join(host.userHome, 'not-here.md');
    expect(errorCodeOf(await fs.request('reveal', { path: missing }))).toBe('NOT_FOUND');
    const moving = { source: host.userHome, parent: host.home, name: 'moved' };
    expect(errorCodeOf(await fs.request('move', moving))).toBe('INVALID_INPUT');
    expect((await stat(host.userHome)).isDirectory()).toBe(true);
  });

  // 真的移进这台电脑的废纸篓：移进去的是测试自己建的文件，验完从废纸篓里清掉。名字每次都不一样：废纸篓是整台电脑共用的，
  // 同名的东西几个进程同时移进去会撞（系统报「没有权限」），验的时候也会认错是哪一份（需求 0121）
  test.runIf(process.platform === 'darwin')(
    'trash：移到废纸篓，原处没有了、废纸篓里有；不存在回 NOT_FOUND',
    async () => {
      const name = `openatelier-trash-${randomUUID()}.md`;
      const directory = await makeTrashableDirectory();
      const file = join(directory, name);
      await writeFile(file, 'x');
      const trashed = join(homedir(), '.Trash', name);
      try {
        expect(errorCodeOf(await fs.request('trash', { path: file }))).toBeUndefined();
        await expect(stat(file)).rejects.toMatchObject({ code: 'ENOENT' });
        expect((await stat(trashed)).isFile()).toBe(true);
        expect(errorCodeOf(await fs.request('trash', { path: file }))).toBe('NOT_FOUND');
      } finally {
        await rm(trashed, { force: true });
        await rm(directory, { recursive: true, force: true });
      }
    },
  );

  /**
   * 照 `watchDir` 的推送跟着记目录里有哪些名字，跟客户端一样：先订再列，upsert 加上、remove 去掉、reset 整个重新列。
   * 推送里随时可能夹着 reset（变化太多、同一进程里别的监听开关后对账，需求 0167），也可能重复报同一项，所以断言的是
   * 照推送算出来的目录内容，不盯着某一条推送（需求 0221）。
   */
  async function followDirectory(directory: string) {
    const watch = await fs.watch(directory);
    const names = new Set<string>();
    const relist = async (): Promise<void> => {
      const listed = namesOf(await list({ path: directory }));
      names.clear();
      listed.forEach((name) => names.add(name));
    };
    await relist();
    const nextEvent = async () => {
      const frame = await watch.next();
      if (frame.t !== 'sub.event') {
        throw new Error(`订阅没在推送：${frame.t}`);
      }
      return fsWatchEventSchema.parse(frame.data);
    };
    return {
      watch,
      nextEvent,
      /** 一条条处理推送，直到目录里的名字合 `isDone`；等不到就一直等，由用例超时挂。 */
      async until(isDone: (current: ReadonlySet<string>) => boolean): Promise<void> {
        while (!isDone(names)) {
          const event = await nextEvent();
          if (event.kind === 'upsert') {
            names.add(event.entry.name);
          } else if (event.kind === 'remove') {
            names.delete(basename(event.path));
          } else {
            await relist();
          }
        }
      },
    };
  }

  test('watchDir：先订再改，照推送跟着记的目录内容跟盘上一致（加上、删掉都跟得上）；目录本身删掉推 reset；不存在的目录订不上', async () => {
    const directory = join(host.userHome, 'watched');
    await mkdir(directory);
    const followed = await followDirectory(directory);
    // 订上马上改：系统的监听可能还没起来，靠订阅时记下的、过一会儿再对一次账补上
    await writeFile(join(directory, 'new.txt'), 'x');
    await followed.until((names) => names.has('new.txt'));
    await rm(join(directory, 'new.txt'));
    await followed.until((names) => !names.has('new.txt'));
    await rm(directory, { recursive: true });
    // 删掉之前已经在路上的 upsert、remove 不算，等到 reset
    let event = await followed.nextEvent();
    while (event.kind !== 'reset') {
      event = await followed.nextEvent();
    }
    fs.client.send({ t: 'unsub', id: followed.watch.id });

    const missing = fs.nextId();
    fs.client.send({ t: 'sub', id: missing, topic: 'fs.watchDir', args: { path: directory } });
    const closed = await fs.client.next(frameOf('sub.closed', missing));
    expect(closed.error?.code).toBe('NOT_FOUND');
  });

  test(
    'cancel：读大目录的 list 发出后马上取消，回 CANCELED；同一条连接照常能用',
    async () => {
      const directory = join(host.userHome, 'huge');
      await fillDirectory(directory, 10_000);
      const id = fs.nextId();
      fs.client.send({ t: 'req', id, method: 'fs.list', input: { path: directory } });
      fs.client.send({ t: 'cancel', id });
      const response = await fs.client.next(frameOf('res', id));
      expect(errorCodeOf(response.result)).toBe('CANCELED');
      const page = await list({ path: directory, limit: 1 });
      expect(page.total).toBe(10_000);
    },
    BIG_DIRECTORY_TIMEOUT_MS,
  );
});
