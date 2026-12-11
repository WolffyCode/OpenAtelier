import { execFile, spawn } from 'node:child_process';
import { createHash, generateKeyPairSync, randomUUID } from 'node:crypto';
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { RemoteError } from '@openatelier/protocol';
import { afterEach, describe, expect, test } from 'vitest';
import { rawPublicKeyOf, signIndex } from '../../updates/release-signing.ts';
import { emptyInstalled, nextInstalled, type InstalledState } from './installed-record.ts';
import { PluginStore } from './plugin-store.ts';
import { verifyPluginFiles } from './verify-files.ts';

const runCommand = promisify(execFile);
const PERMISSION_BITS = 0o777;
const READ_ONLY_DIRECTORY = 0o555;
const READ_ONLY_FILE = 0o444;
const ID = 'tester.store-demo';
const V1 = '0.1.0-beta';
const V2 = '0.2.0-beta';

const PADDING_LENGTH = 700;
const GONE_PLUGINS = 5_000;
const KILL_ROUNDS = 5;
const WANTED_MID_WRITE_KILLS = 3;
const POLL_TIMEOUT_MS = 5_000;
const KILL_TEST_TIMEOUT_MS = 60_000;

const roots: string[] = [];

async function waitUntil(isDone: () => Promise<boolean>): Promise<void> {
  const deadline = Date.now() + POLL_TIMEOUT_MS;
  while (!(await isDone())) {
    if (Date.now() > deadline) {
      throw new Error('等不到');
    }
  }
}

async function temporaryFilesIn(directory: string): Promise<number> {
  return (await readdir(directory)).filter((name) => name.endsWith('.tmp')).length;
}

afterEach(async () => {
  for (const root of roots.splice(0)) {
    // 版本目录是只读的：先放开再删（测试自己的临时目录）
    await runCommand('chmod', ['-R', 'u+rwx', root]);
    await rm(root, { recursive: true, force: true });
  }
});

/** 数据目录带中文和空格（验收 33 的插件仓那半）；另给一个冒充废纸篓的目录。 */
async function setUp() {
  const root = await mkdtemp(join(tmpdir(), 'oa-store-'));
  roots.push(root);
  const home = join(root, '插件 仓', '数据 目录');
  const trashBin = join(root, '废纸 篓');
  await mkdir(home, { recursive: true });
  await mkdir(trashBin);
  return { root, home, trashBin };
}

function trashInto(trashBin: string) {
  return async (path: string): Promise<void> => {
    await rename(path, join(trashBin, `${randomUUID()}-${basename(path)}`));
  };
}

async function refuseTrash(): Promise<void> {
  throw new RemoteError({ code: 'UNAVAILABLE', message: '这台电脑暂时不能移到废纸篓' });
}

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

const testKeys = generateKeyPairSync('ed25519');
const PRIVATE_KEY_PEM = testKeys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const PUBLIC_KEY = rawPublicKeyOf(testKeys.privateKey);

const CONTENT_FILES: Readonly<Record<string, string>> = {
  'page.js': 'export function apply() {}\n',
  'assets/icon.svg': '<svg/>\n',
};

/** 一个解好的插件目录：产物清单照第 2 版写，按需签名。 */
async function writePluginDirectory(
  directory: string,
  options: { version: string; fingerprint?: string; privateKeyPem?: string },
): Promise<void> {
  const files = Object.fromEntries(
    Object.entries(CONTENT_FILES).map(([path, text]) => [path, sha256(text)]),
  );
  const manifest = {
    formatVersion: 2,
    id: ID,
    name: { 'zh-CN': '插件仓演示', en: 'Store demo' },
    categories: ['cards'],
    contributes: { components: [{ type: `${ID}/card` }] },
    pluginApi: { page: 2 },
    parts: ['page'],
    registrations: {
      components: [{ type: `${ID}/card` }],
      cardTypes: [],
      services: [],
      extensionPoints: [],
      extensions: {},
      commands: [],
      themes: [],
    },
    activation: [`component:${ID}/card`],
    inject: { page: [], host: [] },
    imports: { page: {}, host: {} },
    hasNative: false,
    formats: {},
    files,
    fingerprint: options.fingerprint ?? `fp-${options.version}`,
    version: options.version,
    build: { commit: 'abc', committedAt: '2026-12-10T00:00:00Z' },
    changes: [],
  };
  await mkdir(join(directory, 'assets'), { recursive: true });
  for (const [path, text] of Object.entries(CONTENT_FILES)) {
    await writeFile(join(directory, path), text);
  }
  const manifestBytes = Buffer.from(`${JSON.stringify(manifest)}\n`);
  await writeFile(join(directory, 'plugin.json'), manifestBytes);
  if (options.privateKeyPem !== undefined) {
    await writeFile(join(directory, 'plugin.sig'), signIndex(manifestBytes, options.privateKeyPem));
  }
}

async function staged(
  store: PluginStore,
  options: { version: string; fingerprint?: string; privateKeyPem?: string },
): Promise<string> {
  const directory = join(store.paths.staging, `unpack-${randomUUID()}`);
  await writePluginDirectory(directory, options);
  return directory;
}

async function modeOf(path: string): Promise<number> {
  return (await stat(path)).mode & PERMISSION_BITS;
}

function installedWith(...versions: string[]): InstalledState {
  let state = emptyInstalled();
  for (const version of versions) {
    state = nextInstalled(state, {
      type: 'placed',
      id: ID,
      version,
      fingerprint: `fp-${version}`,
      kind: 'personal',
      origin: 'local',
      name: '插件仓演示',
      confirmedCapabilities: '',
    }).state;
  }
  return state;
}

describe('放版本目录（需求 0239）', () => {
  test('放进去以后只读：目录 555、文件 444；同版本同内容回已放过，不同内容拒绝、原来的不动', async () => {
    const { home } = await setUp();
    const store = new PluginStore({ home });
    expect(await store.place(ID, V1, await staged(store, { version: V1 }))).toBe('placed');
    const target = store.versionDirectory(ID, V1);
    expect(await modeOf(target)).toBe(READ_ONLY_DIRECTORY);
    expect(await modeOf(join(target, 'assets'))).toBe(READ_ONLY_DIRECTORY);
    expect(await modeOf(join(target, 'page.js'))).toBe(READ_ONLY_FILE);

    expect(await store.place(ID, V1, await staged(store, { version: V1 }))).toBe('already-placed');
    const other = await staged(store, { version: V1, fingerprint: 'fp-different' });
    expect(await store.place(ID, V1, other)).toBe('conflict');
    expect(JSON.parse(await readFile(join(target, 'plugin.json'), 'utf8'))).toMatchObject({
      fingerprint: `fp-${V1}`,
    });
  });

  test('版本目录只从合规的 id 和完整版本号拼，越界的拼不出来', async () => {
    const { home } = await setUp();
    const store = new PluginStore({ home });
    expect(store.versionDirectory(ID, V1)).toBe(join(home, 'plugins', 'store', ID, V1));
    expect(() => store.versionDirectory(ID, '../../x')).toThrow('不合规');
    expect(() => store.versionDirectory(ID, '0.1.0')).toThrow('不合规');
    expect(() => store.versionDirectory('../tester.x', V1)).toThrow('不合规');
  });
});

describe('删和移进废纸篓（需求 0239）', () => {
  test('只读的版本目录能直接删；不在也不算错', async () => {
    const { home } = await setUp();
    const store = new PluginStore({ home });
    await store.place(ID, V1, await staged(store, { version: V1 }));
    await store.deleteVersion(ID, V1);
    await expect(stat(store.versionDirectory(ID, V1))).rejects.toThrow('ENOENT');
    await expect(store.deleteVersion(ID, V2)).resolves.toBeUndefined();
  });

  test('只读的版本目录能移进废纸篓，内容原样', async () => {
    const { home, trashBin } = await setUp();
    const store = new PluginStore({ home, moveToTrash: trashInto(trashBin) });
    await store.place(ID, V1, await staged(store, { version: V1 }));
    expect(await store.trash(store.versionDirectory(ID, V1))).toEqual({ kind: 'trashed' });
    const [trashed] = await readdir(trashBin);
    expect(trashed).toBeDefined();
    expect(await readFile(join(trashBin, trashed ?? '', 'page.js'), 'utf8')).toBe(
      CONTENT_FILES['page.js'],
    );
    await expect(stat(store.versionDirectory(ID, V1))).rejects.toThrow('ENOENT');
  });

  test('移不进废纸篓就挪进 trash-pending/；下次启动还不成就留着，成了就没了', async () => {
    const { home, trashBin } = await setUp();
    const refusing = new PluginStore({ home, moveToTrash: refuseTrash });
    await refusing.place(ID, V1, await staged(refusing, { version: V1 }));
    const result = await refusing.trash(refusing.versionDirectory(ID, V1));
    expect(result).toMatchObject({ kind: 'pending' });
    await expect(stat(refusing.versionDirectory(ID, V1))).rejects.toThrow('ENOENT');
    expect(await readdir(refusing.paths.trashPending)).toHaveLength(1);

    expect((await refusing.startUp()).pendingTrash).toBe(1);
    const working = new PluginStore({ home, moveToTrash: trashInto(trashBin) });
    expect((await working.startUp()).pendingTrash).toBe(0);
    expect(await readdir(trashBin)).toHaveLength(1);
  });
});

describe('installed.json 和启动（需求 0239）', () => {
  test('写了再读回来一样；文件是 0600', async () => {
    const { home } = await setUp();
    const store = new PluginStore({ home });
    const state = installedWith(V1, V2);
    await store.write(state);
    expect(await store.read()).toEqual({ state, isReadable: true });
    expect(await modeOf(store.paths.installedFile)).toBe(0o600);
  });

  test('启动时清孤儿：记录不认的版本目录移进废纸篓，认的留着；不碰 trash-pending/、staging/', async () => {
    const { home, trashBin } = await setUp();
    const store = new PluginStore({ home, moveToTrash: trashInto(trashBin) });
    await store.place(ID, V1, await staged(store, { version: V1 }));
    await store.write(installedWith(V1));
    // 崩在「目录放好了、installed.json 还没写」之间
    await store.place(ID, V2, await staged(store, { version: V2 }));
    const leftOver = await staged(store, { version: V2 });
    await mkdir(join(store.paths.trashPending, 'kept'), { recursive: true });

    const refusingPending = new PluginStore({
      home,
      moveToTrash: async (path) => {
        if (path.startsWith(store.paths.trashPending)) {
          await refuseTrash();
        }
        await trashInto(trashBin)(path);
      },
    });
    const report = await refusingPending.startUp();
    expect(report).toMatchObject({ isReadable: true, orphansTrashed: 1, pendingTrash: 1 });
    await expect(stat(store.versionDirectory(ID, V1))).resolves.toBeDefined();
    await expect(stat(store.versionDirectory(ID, V2))).rejects.toThrow('ENOENT');
    await expect(stat(leftOver)).resolves.toBeDefined();
  });

  test('installed.json 读不出：当成空的，启动时不动任何版本目录', async () => {
    const { home, trashBin } = await setUp();
    const store = new PluginStore({ home, moveToTrash: trashInto(trashBin) });
    await store.place(ID, V1, await staged(store, { version: V1 }));
    await writeFile(store.paths.installedFile, '{"format": 1, "plu');
    const report = await store.startUp();
    expect(report).toMatchObject({ isReadable: false, orphansTrashed: 0, state: emptyInstalled() });
    await expect(stat(store.versionDirectory(ID, V1))).resolves.toBeDefined();
    expect(await readdir(trashBin)).toEqual([]);
  });

  test(
    '写 installed.json 时进程被杀，下次读到的是完整的旧记录或新记录',
    async () => {
      const { home } = await setUp();
      const store = new PluginStore({ home });
      // 每份约 10 MB：写一次要几十毫秒，看到临时文件再杀，基本都杀在写到一半
      const padding = '卸'.repeat(PADDING_LENGTH);
      const full = {
        ...installedWith(V1, V2),
        uninstalled: Object.fromEntries(
          Array.from({ length: GONE_PLUGINS }, (_, index) => [
            `tester.gone-${index}`,
            {
              kind: 'personal',
              name: `${padding}${index}`,
              lastVersion: V1,
              at: '2026-12-10T00:00:00Z',
            },
          ]),
        ),
      };
      const states = [full, { ...full, uninstalled: {} }];
      await store.write(installedWith(V1));
      const statesFile = join(dirname(home), 'states.json');
      await writeFile(statesFile, JSON.stringify(states));
      const writer = fileURLToPath(
        new URL('./testing/write-installed-forever.ts', import.meta.url),
      );
      let midWriteKills = 0;
      for (let round = 0; round < KILL_ROUNDS; round += 1) {
        const leftOversBefore = await temporaryFilesIn(store.paths.root);
        const child = spawn(process.execPath, [writer, home, statesFile], {
          stdio: ['ignore', 'pipe', 'ignore'],
        });
        await new Promise((resolve) => child.stdout.once('data', resolve));
        // 看到新的临时文件就杀：这时它正在写临时文件、还没改名
        await waitUntil(async () => (await temporaryFilesIn(store.paths.root)) > leftOversBefore);
        child.kill('SIGKILL');
        await new Promise((resolve) => child.once('exit', resolve));
        if ((await temporaryFilesIn(store.paths.root)) > leftOversBefore) {
          midWriteKills += 1;
        }
        const reading = await store.read();
        expect(reading.isReadable).toBe(true);
        expect(states).toContainEqual(reading.state);
      }
      expect(midWriteKills).toBeGreaterThanOrEqual(WANTED_MID_WRITE_KILLS);
    },
    KILL_TEST_TIMEOUT_MS,
  );
});

/** 放好一个版本，再放开写权限，好模拟有人动了它。 */
async function placedVersion(options: { privateKeyPem?: string } = {}) {
  const { home } = await setUp();
  const store = new PluginStore({ home });
  await store.place(ID, V1, await staged(store, { version: V1, ...options }));
  const directory = store.versionDirectory(ID, V1);
  // 模拟有人动了版本目录：先放开写权限
  await runCommand('chmod', ['-R', 'u+w', directory]);
  return { store, directory };
}

describe('加载前核（需求 0239，验收 21）', () => {
  test('完好的过：签了名的是 valid；没签、或者开发版没有公钥的是 none', async () => {
    const signed = await placedVersion({ privateKeyPem: PRIVATE_KEY_PEM });
    expect(await signed.store.verifyBeforeLoad(ID, V1, PUBLIC_KEY)).toMatchObject({
      ok: true,
      signature: 'valid',
    });
    expect(await signed.store.verifyBeforeLoad(ID, V1, null)).toMatchObject({
      ok: true,
      signature: 'none',
    });
    const unsigned = await placedVersion();
    expect(await unsigned.store.verifyBeforeLoad(ID, V1, PUBLIC_KEY)).toMatchObject({
      ok: true,
      signature: 'none',
    });
  });

  test.each([
    [
      '文件被改过',
      async (directory: string) => writeFile(join(directory, 'page.js'), 'evil()\n'),
      { file: 'page.js', reason: 'file-hash' },
    ],
    [
      '少了文件',
      async (directory: string) => rm(join(directory, 'assets', 'icon.svg')),
      { file: 'assets/icon.svg', reason: 'missing-file' },
    ],
    [
      '多了文件',
      async (directory: string) => writeFile(join(directory, 'assets', 'extra.js'), 'x'),
      { file: 'assets/extra.js', reason: 'extra-file' },
    ],
    [
      '有符号链接',
      async (directory: string) => symlink('/etc/hosts', join(directory, 'link.js')),
      { file: 'link.js', reason: 'symlink' },
    ],
  ])('%s：不加载，说清是哪个文件', async (_what, tamper, params) => {
    const { store, directory } = await placedVersion({ privateKeyPem: PRIVATE_KEY_PEM });
    await tamper(directory);
    expect(await store.verifyBeforeLoad(ID, V1, PUBLIC_KEY)).toEqual({
      ok: false,
      problem: { code: 'files-tampered', params },
    });
  });

  test('签名对不上（别的钥匙签的、清单签完又被改）：不加载', async () => {
    const otherKey = generateKeyPairSync('ed25519')
      .privateKey.export({ type: 'pkcs8', format: 'pem' })
      .toString();
    const foreign = await placedVersion({ privateKeyPem: otherKey });
    expect(await foreign.store.verifyBeforeLoad(ID, V1, PUBLIC_KEY)).toEqual({
      ok: false,
      problem: { code: 'bad-signature' },
    });
    const edited = await placedVersion({ privateKeyPem: PRIVATE_KEY_PEM });
    const manifestPath = join(edited.directory, 'plugin.json');
    const manifest: unknown = JSON.parse(await readFile(manifestPath, 'utf8'));
    await writeFile(manifestPath, `${JSON.stringify({ ...Object(manifest), name: '换了名字' })}\n`);
    expect(await edited.store.verifyBeforeLoad(ID, V1, PUBLIC_KEY)).toEqual({
      ok: false,
      problem: { code: 'bad-signature' },
    });
  });

  test('目录里的清单不是这个插件这一版、整个目录不在：不加载', async () => {
    const { store, directory } = await placedVersion();
    const manifestPath = join(directory, 'plugin.json');
    const manifest: unknown = JSON.parse(await readFile(manifestPath, 'utf8'));
    await writeFile(manifestPath, JSON.stringify({ ...Object(manifest), version: V2 }));
    expect(await store.verifyBeforeLoad(ID, V1, null)).toEqual({
      ok: false,
      problem: {
        code: 'files-tampered',
        params: { reason: 'not-this-plugin', file: 'plugin.json' },
      },
    });
    expect(await store.verifyBeforeLoad(ID, V2, null)).toEqual({
      ok: false,
      problem: { code: 'files-tampered', params: { reason: 'missing-directory' } },
    });
  });

  test('改权限不算改内容：放开写权限以后照样过', async () => {
    const { store, directory } = await placedVersion();
    await chmod(join(directory, 'page.js'), 0o644);
    expect(await store.verifyBeforeLoad(ID, V1, null)).toMatchObject({ ok: true });
  });
});

describe('核一个解开的插件目录 verifyPluginFiles（需求 0238「设计」第 8 条）', () => {
  test('盘上的路径不合 isPluginFilePath（NFD 写的名字）：bad-path', async () => {
    const { store, directory } = await placedVersion();
    const decomposed = 'cafe\u0301.js';
    await writeFile(join(directory, decomposed), 'x');
    expect(await verifyPluginFiles(directory, null)).toEqual({
      ok: false,
      problem: 'bad-path',
      file: decomposed,
    });
    expect(await store.verifyBeforeLoad(ID, V1, null)).toEqual({
      ok: false,
      problem: { code: 'files-tampered', params: { reason: 'bad-path', file: decomposed } },
    });
  });

  test('清单 files 表里按 NFC 加不分大小写算重名：duplicate', async () => {
    const { directory } = await placedVersion();
    const manifestPath = join(directory, 'plugin.json');
    const manifest: unknown = JSON.parse(await readFile(manifestPath, 'utf8'));
    const files = { ...Reflect.get(Object(manifest), 'files'), 'PAGE.js': sha256('x') };
    await writeFile(manifestPath, JSON.stringify({ ...Object(manifest), files }));
    expect(await verifyPluginFiles(directory, null)).toEqual({
      ok: false,
      problem: 'duplicate',
      file: 'page.js',
    });
  });

  test('plugin.json 不是合规的产物清单：bad-manifest；加载前核当成被改过', async () => {
    const { store, directory } = await placedVersion();
    await writeFile(join(directory, 'plugin.json'), '{"id": 1}');
    expect(await verifyPluginFiles(directory, null)).toEqual({
      ok: false,
      problem: 'bad-manifest',
      file: 'plugin.json',
    });
    expect(await store.verifyBeforeLoad(ID, V1, null)).toEqual({
      ok: false,
      problem: {
        code: 'files-tampered',
        params: { reason: 'bad-manifest', file: 'plugin.json' },
      },
    });
  });

  test('签名先于清单核：签完又改成读不出的清单，报的是 signature', async () => {
    const { directory } = await placedVersion({ privateKeyPem: PRIVATE_KEY_PEM });
    await writeFile(join(directory, 'plugin.json'), 'not json');
    expect(await verifyPluginFiles(directory, PUBLIC_KEY)).toEqual({
      ok: false,
      problem: 'signature',
    });
  });
});
