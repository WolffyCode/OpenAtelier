// 假 GitHub 上的插件市场（需求 0254 写在 apps/host 的测试帮手里，0255 挪进 testkit，〔服务〕和端到端共用这一份）：现打的包发成
// 预发布 release，总清单照流水线的做法现生成条目、用测试钥匙签。testkit 不能 import 脚本和 host-core，生成条目、签名都起子进程
// 跑仓库里的脚本
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  pluginEntrySchema,
  RELEASE_REPOSITORY,
  type PluginEntry,
  type ReleaseIndex,
} from '@openatelier/protocol';
import { z } from '@openatelier/sdk';
import { startFakeGitHubReleases } from './fake-github-releases.ts';
import { removePluginHome } from './plugin-fixtures.ts';
import { TEST_SIGNING_KEY_PEM } from './test-signing.ts';

const runFile = promisify(execFile);

const REPOSITORY_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const PLUGIN_ENTRY_SCRIPT = fileURLToPath(
  new URL('../../../../scripts/plugins/plugin-entry.ts', import.meta.url),
);
const SIGN_INDEX_SCRIPT = fileURLToPath(
  new URL('../../../../scripts/plugins/testing/sign-index-fixture.ts', import.meta.url),
);
/** 测试里市场上的插件都按这个最低软件版本发，host 用 test-signing.ts 的 `TEST_MARKET_APP_VERSION`。 */
const MARKET_MIN_APP = '0.0.1-beta';
const PUBLISHED_AT = '2026-12-11T00:00:00.000Z';
const KEY_FILE_MODE = 0o600;

/**
 * 发到假市场的一个包。`entry` 改脚本生成的条目：`minApp`、`changes` 是流水线另算的（按软件 release、git 记录），测试里按需改，
 * 也能改出流水线不会生成的条目来测核对。
 */
export interface PublishedPackage {
  readonly id: string;
  readonly file: string;
  readonly entry?: (entry: PluginEntry) => PluginEntry;
}

/** 假 GitHub 上的插件市场：发一批包（连同总清单），撤回；用完 `close`。 */
export interface PluginMarket {
  readonly baseUrl: string;
  /**
   * 把这几个包发上去（每个一条预发布 release，附件就是包），再发一份新的总清单：之前发过的照留，同一个插件换成这一版。
   * `withdrawn` 写进顶层的撤回记录。
   */
  publish(
    packages: readonly PublishedPackage[],
    withdrawn?: ReleaseIndex['withdrawn']['plugins'],
  ): Promise<void>;
  /** 删掉这个插件现在这一版的 release（包下不下来了），总清单照旧。 */
  dropPackage(id: string): void;
  /** 关掉假 GitHub、删掉临时目录。 */
  close(): Promise<void>;
}

// 照流水线：现在的总清单写进临时文件，跑 plugin-entry 生成这个包的条目（requires.plugins 按总清单推），再补 minApp
async function entryOf(
  published: PublishedPackage,
  index: ReleaseIndex,
  scratch: string,
): Promise<PluginEntry> {
  const { file } = published;
  const indexFile = join(scratch, `index-${String(index.sequence)}.json`);
  await writeFile(indexFile, JSON.stringify(index));
  const { stdout } = await runFile(
    process.execPath,
    [PLUGIN_ENTRY_SCRIPT, file, '--index', indexFile, '--published-at', PUBLISHED_AT],
    { cwd: REPOSITORY_ROOT },
  );
  const line = stdout.trim().split('\n').at(-1) ?? '';
  const draft = z.record(z.string(), z.unknown()).parse(JSON.parse(line));
  const entry = pluginEntrySchema.parse({ ...draft, minApp: MARKET_MIN_APP });
  return published.entry === undefined ? entry : published.entry(entry);
}

// 用测试钥匙签这份总清单，回签名文件的内容
async function signatureOf(indexBytes: Buffer, scratch: string, sequence: number): Promise<Buffer> {
  const indexFile = join(scratch, `signed-index-${String(sequence)}.json`);
  const signatureFile = `${indexFile}.sig`;
  await writeFile(indexFile, indexBytes);
  await runFile(
    process.execPath,
    [
      SIGN_INDEX_SCRIPT,
      indexFile,
      '--sign-key-file',
      join(scratch, 'signing-key.pem'),
      '--out',
      signatureFile,
    ],
    { cwd: REPOSITORY_ROOT },
  );
  return readFile(signatureFile);
}

/** 起一个假 GitHub 当插件市场，总清单用测试钥匙签。 */
export async function startPluginMarket(): Promise<PluginMarket> {
  const fake = await startFakeGitHubReleases(RELEASE_REPOSITORY);
  const scratch = await mkdtemp(join(tmpdir(), 'oa-plugin-market-'));
  await writeFile(join(scratch, 'signing-key.pem'), TEST_SIGNING_KEY_PEM, { mode: KEY_FILE_MODE });
  let index: ReleaseIndex = {
    format: 1,
    sequence: 1,
    generatedAt: PUBLISHED_AT,
    repository: RELEASE_REPOSITORY,
    app: { beta: null, release: null },
    plugins: {},
    withdrawn: { app: [], plugins: {} },
  };
  // 每个插件现在这一版的 release tag（总清单里插件那一格是 unknown，这里自己记）
  const tags = new Map<string, string>();
  return {
    baseUrl: fake.baseUrl,
    async close() {
      await fake.close();
      await removePluginHome(scratch);
    },
    dropPackage(id) {
      const tag = tags.get(id);
      if (tag === undefined) {
        throw new Error(`市场上没有 ${id}`);
      }
      fake.deleteRelease(tag);
    },
    async publish(packages, withdrawn = {}) {
      const plugins = { ...index.plugins };
      for (const published of packages) {
        const { id, file } = published;
        const entry = await entryOf(published, { ...index, plugins }, scratch);
        fake.publishWithAssets(
          { tag: entry.tag, isPrerelease: true },
          { [basename(file)]: await readFile(file) },
        );
        plugins[id] = { beta: entry, release: null };
        tags.set(id, entry.tag);
      }
      index = {
        ...index,
        sequence: index.sequence + 1,
        plugins,
        withdrawn: { app: [], plugins: withdrawn },
      };
      const bytes = Buffer.from(JSON.stringify(index));
      fake.publishWithAssets(
        { tag: `index-${String(index.sequence)}` },
        {
          'index.json': bytes,
          'index.json.sig': await signatureOf(bytes, scratch, index.sequence),
        },
      );
    },
  };
}
