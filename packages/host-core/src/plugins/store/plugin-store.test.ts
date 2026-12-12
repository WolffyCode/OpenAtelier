import { execFile, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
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
import { testProductManifestOf, testRegistrationsOf } from '@openatelier/protocol/testing';
import { newTestSigningKey } from '@openatelier/testkit/node';
import { afterEach, describe, expect, test } from 'vitest';
import { signIndex } from '../../updates/release-signing.ts';
import { emptyInstalled, nextInstalled, type InstalledState } from './installed-record.ts';
import { PluginStore } from './plugin-store.ts';
import { verifyPluginFiles } from './verify-files.ts';
import { forbiddenTrash } from './testing/forbidden-trash.ts';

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

// 不关心警告的用例用它；要看警告的用 recordingLogger
const quietLogger = { warn: (): void => undefined };

function recordingLogger() {
  const warnings: string[] = [];
  return {
    warnings,
    warn: (...parts: unknown[]): void => void warnings.push(parts.map(String).join(' ')),
  };
}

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

const { privateKeyPem: PRIVATE_KEY_PEM, publicKey: PUBLIC_KEY } = newTestSigningKey();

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
  const manifest = testProductManifestOf({
    id: ID,
    name: { 'zh-CN': '插件仓演示', en: 'Store demo' },
    contributes: { components: [{ type: `${ID}/card` }] },
    registrations: testRegistrationsOf({ components: [{ type: `${ID}/card` }] }),
    activation: [`component:${ID}/card`],
    files,
    fingerprint: options.fingerprint ?? `fp-${options.version}`,
    version: options.version,
    build: { commit: 'abc', committedAt: '2026-12-10T00:00:00Z' },
  });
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
    const store = new PluginStore({ logger: quietLogger, home, moveToTrash: forbiddenTrash });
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
    const store = new PluginStore({ logger: quietLogger, home, moveToTrash: forbiddenTrash });
    expect(store.versionDirectory(ID, V1)).toBe(join(home, 'plugins', 'store', ID, V1));
    expect(() => store.versionDirectory(ID, '../../x')).toThrow('不合规');
    expect(() => store.versionDirectory(ID, '0.1.0')).toThrow('不合规');
    expect(() => store.versionDirectory('../tester.x', V1)).toThrow('不合规');
  });
});

describe('删和移进废纸篓（需求 0239）', () => {
  test('只读的版本目录能直接删；不在也不算错', async () => {
    const { home } = await setUp();
    const store = new PluginStore({ logger: quietLogger, home, moveToTrash: forbiddenTrash });
    await store.place(ID, V1, await staged(store, { version: V1 }));
    await store.deleteVersion(ID, V1);
    await expect(stat(store.versionDirectory(ID, V1))).rejects.toThrow('ENOENT');
    await expect(store.deleteVersion(ID, V2)).resolves.toBeUndefined();
  });

  test('只读的版本目录能移进废纸篓，内容原样', async () => {
    const { home, trashBin } = await setUp();
    const store = new PluginStore({ logger: quietLogger, home, moveToTrash: trashInto(trashBin) });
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
    const refusing = new PluginStore({ logger: quietLogger, home, moveToTrash: refuseTrash });
    await refusing.place(ID, V1, await staged(refusing, { version: V1 }));
    const result = await refusing.trash(refusing.versionDirectory(ID, V1));
    expect(result).toMatchObject({ kind: 'pending' });
    await expect(stat(refusing.versionDirectory(ID, V1))).rejects.toThrow('ENOENT');
    expect(await readdir(refusing.paths.trashPending)).toHaveLength(1);

    expect((await refusing.startUp()).pendingTrash).toBe(1);
    const working = new PluginStore({
      logger: quietLogger,
      home,
      moveToTrash: trashInto(trashBin),
    });
    expect((await working.startUp()).pendingTrash).toBe(0);
    expect(await readdir(trashBin)).toHaveLength(1);
  });
});

describe('installed.json 和启动（需求 0239）', () => {
  test('写了再读回来一样；文件是 0600', async () => {
    const { home } = await setUp();
    const store = new PluginStore({ logger: quietLogger, home, moveToTrash: forbiddenTrash });
    const state = installedWith(V1, V2);
    await store.write(state);
    expect(await store.read()).toEqual({ state, isReadable: true });
    expect(await modeOf(store.paths.installedFile)).toBe(0o600);
  });

  test('启动时清孤儿：记录不认的版本目录移进废纸篓，认的留着；不碰 trash-pending/、staging/', async () => {
    const { home, trashBin } = await setUp();
    const store = new PluginStore({ logger: quietLogger, home, moveToTrash: trashInto(trashBin) });
    await store.place(ID, V1, await staged(store, { version: V1 }));
    await store.write(installedWith(V1));
    // 崩在「目录放好了、installed.json 还没写」之间
    await store.place(ID, V2, await staged(store, { version: V2 }));
    const leftOver = await staged(store, { version: V2 });
    await mkdir(join(store.paths.trashPending, 'kept'), { recursive: true });

    const refusingPending = new PluginStore({
      logger: quietLogger,
      home,
      moveToTrash: async (path) => {
        if (path.startsWith(store.paths.trashPending)) {
          await refuseTrash();
        }
        await trashInto(trashBin)(path);
      },
    });
    const report = await refusingPending.startUp();
    expect(report).toMatchObject({ isReset: false, orphansTrashed: 1, pendingTrash: 1 });
    await expect(stat(store.versionDirectory(ID, V1))).resolves.toBeDefined();
    await expect(stat(store.versionDirectory(ID, V2))).rejects.toThrow('ENOENT');
    await expect(stat(leftOver)).resolves.toBeDefined();
  });

  test('installed.json 读不出（需求 0278）：它和装过的版本都进废纸篓，从空的重来，之后记得上', async () => {
    const { home, trashBin } = await setUp();
    const store = new PluginStore({ logger: quietLogger, home, moveToTrash: trashInto(trashBin) });
    await store.write(installedWith(V1, V2));
    await store.place(ID, V1, await staged(store, { version: V1 }));
    await store.place(ID, V2, await staged(store, { version: V2 }));
    // 旧格式：0268 起 fallback.step 必填，以前自动换回过的记录就对不上了
    const oldRecord = JSON.parse(await readFile(store.paths.installedFile, 'utf8'));
    oldRecord.plugins[ID].fallback = {
      bad: V2,
      now: 'previous',
      problem: { code: 'apply-failed' },
    };
    const oldText = JSON.stringify(oldRecord);
    await writeFile(store.paths.installedFile, oldText);
    const report = await store.startUp();
    expect(report).toMatchObject({ isReset: true, orphansTrashed: 2, state: emptyInstalled() });
    await expect(stat(store.paths.installedFile)).rejects.toThrow('ENOENT');
    await expect(stat(store.versionDirectory(ID, V1))).rejects.toThrow('ENOENT');
    await expect(stat(store.versionDirectory(ID, V2))).rejects.toThrow('ENOENT');
    const trashedRecord = (await readdir(trashBin)).find((name) => name.endsWith('installed.json'));
    expect(await readFile(join(trashBin, String(trashedRecord)), 'utf8')).toBe(oldText);
    expect(await store.read()).toEqual({ state: emptyInstalled(), isReadable: true });
    const placed = {
      type: 'placed',
      id: ID,
      version: V1,
      fingerprint: `fp-${V1}`,
      kind: 'personal',
      origin: 'local',
      name: '插件仓演示',
      confirmedCapabilities: '',
    } as const;
    const change = await store.apply([placed], { data: [], secrets: () => [] });
    expect(change.isRecorded).toBe(true);
    expect((await store.startUp()).isReset).toBe(false);
  });

  test('读不出的 installed.json 进不了废纸篓：挪进 trash-pending/，照样从空的重来，下次启动再移', async () => {
    const { home, trashBin } = await setUp();
    let isTrashWorking = false;
    const store = new PluginStore({
      logger: quietLogger,
      home,
      moveToTrash: async (path) => {
        if (!isTrashWorking) {
          await refuseTrash();
        }
        await trashInto(trashBin)(path);
      },
    });
    await mkdir(store.paths.root);
    await writeFile(store.paths.installedFile, '{"format": 1, "plu');
    const report = await store.startUp();
    expect(report).toMatchObject({ isReset: true, pendingTrash: 1, state: emptyInstalled() });
    await expect(stat(store.paths.installedFile)).rejects.toThrow('ENOENT');
    isTrashWorking = true;
    expect(await store.startUp()).toMatchObject({ isReset: false, pendingTrash: 0 });
    expect((await readdir(trashBin)).some((name) => name.endsWith('installed.json'))).toBe(true);
  });

  test('从空的重来崩在中间（记录移走了、版本目录还在）：下次启动剩下的当孤儿进废纸篓', async () => {
    const { home, trashBin } = await setUp();
    const store = new PluginStore({ logger: quietLogger, home, moveToTrash: trashInto(trashBin) });
    await store.place(ID, V1, await staged(store, { version: V1 }));
    // 记录已经移走，就是没有 installed.json
    const report = await store.startUp();
    expect(report).toMatchObject({ isReset: false, orphansTrashed: 1, state: emptyInstalled() });
    await expect(stat(store.versionDirectory(ID, V1))).rejects.toThrow('ENOENT');
  });

  test(
    '写 installed.json 时进程被杀，下次读到的是完整的旧记录或新记录',
    async () => {
      const { home } = await setUp();
      const store = new PluginStore({ logger: quietLogger, home, moveToTrash: forbiddenTrash });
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
        // 子进程没打「writing」就退出（脚本出错）时立刻失败，不干等到超时
        await Promise.race([
          new Promise((resolve) => child.stdout.once('data', resolve)),
          new Promise((_resolve, reject) => {
            child.once('exit', (code) =>
              reject(new Error(`写记录的子进程提前退出：${String(code)}`)),
            );
          }),
        ]);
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
  const store = new PluginStore({ logger: quietLogger, home, moveToTrash: forbiddenTrash });
  await store.place(ID, V1, await staged(store, { version: V1, ...options }));
  const directory = store.versionDirectory(ID, V1);
  // 模拟有人动了版本目录：先放开写权限
  await runCommand('chmod', ['-R', 'u+w', directory]);
  return { store, directory };
}

describe('加载前核（需求 0239，验收 21）', () => {
  test('完好的过：签了名的是 valid；开发版没有公钥是 unchecked；没签是 unsigned', async () => {
    const signed = await placedVersion({ privateKeyPem: PRIVATE_KEY_PEM });
    expect(await signed.store.verifyBeforeLoad(ID, V1, PUBLIC_KEY)).toMatchObject({
      ok: true,
      signature: 'valid',
    });
    expect(await signed.store.verifyBeforeLoad(ID, V1, null)).toMatchObject({
      ok: true,
      signature: 'unchecked',
    });
    const unsigned = await placedVersion();
    expect(await unsigned.store.verifyBeforeLoad(ID, V1, PUBLIC_KEY)).toMatchObject({
      ok: true,
      signature: 'unsigned',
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
    const foreign = await placedVersion({ privateKeyPem: newTestSigningKey().privateKeyPem });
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

describe('一审改的（需求 0239）', () => {
  test('移进废纸篓前解除只读只给属主加位：私有目录 700、私有文件 600、脚本的执行位都原样', async () => {
    const { root, home } = await setUp();
    const store = new PluginStore({ logger: quietLogger, home, moveToTrash: refuseTrash });
    const data = join(root, '数据 目录');
    await mkdir(data, { mode: 0o700 });
    await chmod(data, 0o700);
    await writeFile(join(data, 'secret.json'), '{}', { mode: 0o600 });
    await writeFile(join(data, 'run.sh'), '#!/bin/sh\n', { mode: 0o700 });
    expect(await store.trash(data)).toMatchObject({ kind: 'pending' });
    const [pending] = await readdir(store.paths.trashPending);
    const moved = join(store.paths.trashPending, pending ?? '');
    expect(await modeOf(moved)).toBe(0o700);
    expect(await modeOf(join(moved, 'secret.json'))).toBe(0o600);
    expect(await modeOf(join(moved, 'run.sh'))).toBe(0o700);
  });

  test('第一次放版本目录就把 plugins/、store/ 建成 0700；数据目录不在时不替它建', async () => {
    const { root, home } = await setUp();
    const store = new PluginStore({ logger: quietLogger, home, moveToTrash: forbiddenTrash });
    const from = join(root, `unpack-${randomUUID()}`);
    await writePluginDirectory(from, { version: V1 });
    expect(await store.place(ID, V1, from)).toBe('placed');
    expect(await modeOf(store.paths.root)).toBe(0o700);
    expect(await modeOf(store.paths.store)).toBe(0o700);
    const missingHome = join(root, '没有 这个');
    const orphanStore = new PluginStore({
      logger: quietLogger,
      home: missingHome,
      moveToTrash: forbiddenTrash,
    });
    const other = join(root, `unpack-${randomUUID()}`);
    await writePluginDirectory(other, { version: V1 });
    await expect(orphanStore.place(ID, V1, other)).rejects.toThrow('ENOENT');
    await expect(stat(missingHome)).rejects.toThrow('ENOENT');
  });

  test('设只读失败（里面有符号链接）时目录挪回原处再抛，插件仓里不留半放好的版本', async () => {
    const { home } = await setUp();
    const store = new PluginStore({ logger: quietLogger, home, moveToTrash: forbiddenTrash });
    const from = await staged(store, { version: V1 });
    await symlink('/etc/hosts', join(from, 'link.js'));
    await expect(store.place(ID, V1, from)).rejects.toThrow('符号链接');
    await expect(stat(store.versionDirectory(ID, V1))).rejects.toThrow('ENOENT');
    expect(await readFile(join(from, 'page.js'), 'utf8')).toBe(CONTENT_FILES['page.js']);
  });

  test('清孤儿时一项清不掉不挡启动：记一条警告、报没清掉几个，下次再清', async () => {
    const { home } = await setUp();
    const logger = recordingLogger();
    const store = new PluginStore({ logger, home, moveToTrash: refuseTrash });
    await store.place(ID, V1, await staged(store, { version: V1 }));
    await store.write(emptyInstalled());
    // trash-pending 的位置被一个文件占着，连挪进去都不成
    await writeFile(store.paths.trashPending, '');
    const report = await store.startUp();
    expect(report).toMatchObject({ isReset: false, orphansTrashed: 0, orphansLeft: 1 });
    expect(logger.warnings).toHaveLength(1);
    await expect(stat(store.versionDirectory(ID, V1))).resolves.toBeDefined();
  });

  test('读 installed.json 出错（不是内容坏）原样抛，不当成「什么都没装」', async () => {
    const { home } = await setUp();
    const store = new PluginStore({ logger: quietLogger, home, moveToTrash: forbiddenTrash });
    await mkdir(store.paths.installedFile, { recursive: true });
    await expect(store.read()).rejects.toThrow('EISDIR');
    await expect(store.startUp()).rejects.toThrow('EISDIR');
  });

  test('版本目录本身是符号链接：不跟进去，报 symlink', async () => {
    const { root, home } = await setUp();
    const store = new PluginStore({ logger: quietLogger, home, moveToTrash: forbiddenTrash });
    const elsewhere = join(root, 'elsewhere');
    await writePluginDirectory(elsewhere, { version: V1 });
    await mkdir(join(store.paths.store, ID), { recursive: true });
    await symlink(elsewhere, store.versionDirectory(ID, V1));
    expect(await store.verifyBeforeLoad(ID, V1, null)).toEqual({
      ok: false,
      problem: { code: 'files-tampered', params: { reason: 'symlink' } },
    });
  });

  test('签过名的删掉 plugin.sig 照样过、回 unsigned：能不能加载要再过装的那一步的身份规则', async () => {
    const { store, directory } = await placedVersion({ privateKeyPem: PRIVATE_KEY_PEM });
    await rm(join(directory, 'plugin.sig'));
    expect(await store.verifyBeforeLoad(ID, V1, PUBLIC_KEY)).toMatchObject({
      ok: true,
      signature: 'unsigned',
    });
  });
});

function placedEvent(version: string) {
  return {
    type: 'placed',
    id: ID,
    version,
    fingerprint: version,
    kind: 'official',
    origin: 'market',
    name: { 'zh-CN': '演示', en: 'Demo' },
    confirmedCapabilities: '',
  } as const;
}

describe('照状态机记事件 apply（需求 0250）', () => {
  test('几次一起调排成一队：后写的不盖掉先写的；回剩下要编排做的起停', async () => {
    const { home, trashBin } = await setUp();
    const store = new PluginStore({ logger: quietLogger, home, moveToTrash: trashInto(trashBin) });
    await store.apply([placedEvent(V1)], { data: [], secrets: () => [] });
    const [trial, failed] = await Promise.all([
      store.apply([{ type: 'trial-started', id: ID, version: V1, generation: 1, at: 'a' }], {
        data: [],
        secrets: () => [],
      }),
      store.apply(
        [
          {
            type: 'failed',
            id: ID,
            version: V1,
            problem: { code: 'apply-failed' },
            at: 'b',
          },
        ],
        { data: [], secrets: () => [] },
      ),
    ]);
    expect(trial.state.plugins[ID]?.trial).toBeDefined();
    expect(failed.runtimeEffects).toEqual([{ type: 'stop', id: ID }]);
    const { state } = await store.read();
    expect(state.plugins[ID]).toMatchObject({ isEnabled: false, disabledReason: 'problem' });
    expect(state.plugins[ID]?.trial).toBeUndefined();
  });

  test('installed.json 内容坏了：什么都不改、不写，回没记上', async () => {
    const { home, trashBin } = await setUp();
    const store = new PluginStore({ logger: quietLogger, home, moveToTrash: trashInto(trashBin) });
    await store.apply([placedEvent(V1)], { data: [], secrets: () => [] });
    const broken = '{"format": 1, "plu';
    await writeFile(store.paths.installedFile, broken);
    const change = await store.apply([{ type: 'host-stopping' }], { data: [], secrets: () => [] });
    expect(change).toMatchObject({ isRecorded: false, runtimeEffects: [] });
    expect(await readFile(store.paths.installedFile, 'utf8')).toBe(broken);
  });
});
