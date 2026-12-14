/**
 * 〔流水线〕发插件（需求 0247、0249，设计第 20.2 节验收 29、30）：两个回声夹具的 v1 源码拷进一个临时仓库的 `plugins/`，
 * 照流水线的顺序走 plan → 每个插件构建 → 核包、用测试钥匙签名 → 用公钥再核、发预发布 release → 重算总清单 → 撤回，
 * 都对着假 GitHub。
 */
import {
  appendFileSync,
  cpSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { signIndex } from '@openatelier/host-core/release-signing';
import {
  type PluginEntry,
  pluginEntrySchema,
  productManifestSchema,
  type ReleaseIndex,
} from '@openatelier/protocol';
import { PLUGIN_API_LEVELS, z } from '@openatelier/sdk';
import { newTestSigningKey } from '@openatelier/testkit/node';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { packagePlugin } from '../plugins/packaging.ts';
import { signPluginPackage } from '../plugins/signing.ts';
import { composeCurrentIndex } from './index-release.ts';
import { NOTHING_PENDING, type PendingRelease, readPendingRelease } from './pending-release.ts';
import { PIPELINE_ENV } from './pipeline-environment.ts';
import { buildPluginRelease } from './plugin-build.ts';
import {
  checkPluginBuild,
  PLUGIN_BUILD_RESULT_FILE,
  pluginArtifactNameOf,
  publishPlannedPlugins,
} from './plugin-release.ts';
import type { PluginPlan } from './plugin-plan.ts';
import { planRelease, type ReleasePlan } from './release-plan.ts';
import { pluginManifestNameOf, pluginPackageNameOf, pluginTagOf } from './release-tags.ts';
import {
  closeFakeGitHubs,
  fakeReleaseStore,
  type FakeReleaseStore,
} from './testing/fake-release-store.ts';
import {
  git,
  mergeInto,
  newDirectory,
  newRepository,
  removeTemporaryRepositories,
} from './testing/git-history.ts';
import { appEntryFixture, seedApp, TEST_GITHUB_REPOSITORY } from './testing/release-fixtures.ts';
import { writeReleaseSeeds } from './release-seeds.ts';
import { withdrawRelease } from './withdrawal.ts';

afterEach(removeTemporaryRepositories);
afterEach(closeFakeGitHubs);
afterEach(() => {
  vi.unstubAllEnvs();
});

const REPOSITORY_ROOT = resolve(import.meta.dirname, '..', '..');
const SERVICE = 'openatelier.test-echo';
const CARD = 'openatelier.test-echo-card';
// 夹具在 tests/fixtures/plugins/ 下，流水线只认 plugins/，拷进临时仓库时放到 plugins/<目录名> 下
const FIXTURES_ROOT = join(REPOSITORY_ROOT, 'tests', 'fixtures', 'plugins');
const ECHO_DIRECTORIES = { [SERVICE]: 'test-echo', [CARD]: 'test-echo-card' };
const ECHO_IDS = Object.keys(ECHO_DIRECTORIES);
const SERVICE_SOURCE = 'plugins/test-echo/src/host/index.ts';
/**
 * 认这一版接口级别的软件：两个回声夹具照现在的级别打包，minApp 就是它（没有 hostPluginApi 的旧版本装不了，见
 * plugin-entries.test.ts）。
 */
const CURRENT_LEVEL_APP = appEntryFixture('0.0.0-beta', {
  pluginApi: PLUGIN_API_LEVELS.page,
  hostPluginApi: PLUGIN_API_LEVELS.host,
});
const INDEX_TIME = new Date('2026-12-12T09:00:00.000Z');
/** 构建两个真插件，负载高时也给够。 */
const PIPELINE_TIMEOUT_MS = 120_000;

const key = newTestSigningKey();

/**
 * 临时仓库：两个回声夹具的源码（node_modules 的链接拷成绝对路径，在仓库外照样找得到依赖，不入库），打两个起点标签，
 * 合进 beta。`serviceRole` 给了就让回声服务（系统插件）担这个界面角色，它就要进安装包（需求 0268）。
 */
function repositoryWithEchoPlugins(serviceRole?: string): string {
  const repository = newRepository();
  for (const directory of Object.values(ECHO_DIRECTORIES)) {
    cpSync(join(FIXTURES_ROOT, directory), join(repository, 'plugins', directory), {
      recursive: true,
      verbatimSymlinks: false,
    });
  }
  if (serviceRole !== undefined) {
    const manifestFile = join(repository, 'plugins', ECHO_DIRECTORIES[SERVICE], 'plugin.json');
    const manifest: unknown = JSON.parse(readFileSync(manifestFile, 'utf8'));
    writeFileSync(manifestFile, JSON.stringify({ ...Object(manifest), uiRole: serviceRole }));
  }
  writeFileSync(join(repository, '.gitignore'), 'node_modules\n');
  git(repository, 'add', '--all');
  git(repository, 'commit', '--quiet', '-m', 'chore: 搭骨架');
  for (const id of ECHO_IDS) {
    git(repository, 'tag', `major/${id}@0`);
  }
  git(repository, 'branch', 'beta');
  mergeInto(repository, 'beta', 'alpha');
  return repository;
}

/** 在 alpha 上提交一个改动，再合进 beta（流水线在 beta 的检出上跑）。 */
function changeOnAlpha(repository: string, title: string, change: () => void): void {
  git(repository, 'switch', '--quiet', 'alpha');
  change();
  git(repository, 'add', '--all');
  git(repository, 'commit', '--quiet', '-m', title);
  mergeInto(repository, 'beta', 'alpha');
}

/** plan 里回声服务那一条；没有就是测试搭错了。 */
function serviceIn(plan: ReleasePlan): PluginPlan {
  const plugin = plan.plugins[SERVICE];
  if (plugin === undefined) {
    throw new Error('plan 里没有回声服务');
  }
  return plugin;
}

async function planOf(repository: string, store: FakeReleaseStore): Promise<ReleasePlan> {
  return planRelease({
    repository,
    store,
    indexPublicKey: key.publicKey,
    githubRepository: TEST_GITHUB_REPOSITORY,
    isPublishing: true,
  });
}

/** 照流水线：每个要构建的插件一个构建目录，构建 → 核 → 签。返回 `id → 产物目录`。 */
async function buildAndSign(
  repository: string,
  plan: ReleasePlan,
): Promise<(id: string) => string> {
  const artifacts = newDirectory();
  const directoryOf = (id: string) => join(artifacts, id);
  const toBuild = Object.entries(plan.plugins).filter(([, plugin]) => plugin.decision === 'build');
  for (const [id] of toBuild) {
    mkdirSync(directoryOf(id));
    await buildPluginRelease({ repository, plan, id, outDirectory: directoryOf(id) });
    const checked = await checkPluginBuild({
      plan,
      id,
      directory: directoryOf(id),
      publicKey: null,
    });
    if (checked !== undefined) {
      await signPluginPackage({
        file: checked.file,
        sign: (bytes) => signIndex(bytes, key.privateKeyPem),
        publicKey: key.publicKey,
      });
    }
  }
  return directoryOf;
}

async function publishAll(
  store: FakeReleaseStore,
  plan: ReleasePlan,
  directoryOf: (id: string) => string,
): Promise<string[]> {
  return publishPlannedPlugins({
    store,
    plan,
    directoryOf,
    publicKey: key.publicKey,
    workDirectory: newDirectory(),
  });
}

/** 软件 0.0.0-beta 已经从 alpha 现在的提交发过：临时仓库里软件算出来的也是这一版，plan 判「没改」。 */
function seedAppAtAlpha(store: FakeReleaseStore, repository: string): void {
  seedApp(store, CURRENT_LEVEL_APP, git(repository, 'rev-parse', 'alpha'));
}

/** 照 index 那一步重算一份总清单。 */
async function indexOf(
  store: FakeReleaseStore,
  repository: string,
  pending: PendingRelease = NOTHING_PENDING,
): Promise<ReleaseIndex> {
  return composeCurrentIndex({
    store,
    repository,
    githubRepository: TEST_GITHUB_REPOSITORY,
    pending,
    now: INDEX_TIME,
  });
}

const channelsSchema = z.object({ beta: pluginEntrySchema, release: z.null() });

/** 总清单里这个插件的 beta 条目；没有、或者不是合格的条目是 undefined。 */
function betaOf(index: ReleaseIndex, id: string): PluginEntry | undefined {
  const parsed = channelsSchema.safeParse(index.plugins[id]);
  return parsed.success ? parsed.data.beta : undefined;
}

function sha256Of(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

describe('〔流水线〕发插件', () => {
  test(
    '两个回声夹具的 v1：各自构建、签名，发成预发布 release，传包和产物清单，不设 latest；再跑一次什么都不用做',
    async () => {
      const repository = repositoryWithEchoPlugins();
      const store = await fakeReleaseStore();
      const plan = await planOf(repository, store);
      expect(Object.keys(plan.plugins).toSorted()).toEqual(ECHO_IDS.toSorted());
      const directoryOf = await buildAndSign(repository, plan);
      const tags = await publishAll(store, plan, directoryOf);
      expect(tags.toSorted()).toEqual(
        ECHO_IDS.map((id) => pluginTagOf(id, '0.0.0-beta')).toSorted(),
      );

      const tag = pluginTagOf(SERVICE, '0.0.0-beta');
      const release = store.github.releases().find((candidate) => candidate.tag === tag);
      expect(release).toMatchObject({
        isDraft: false,
        isPrerelease: true,
        targetCommit: plan.alphaCommit,
      });
      expect(release?.assets.map((asset) => asset.name).toSorted()).toEqual(
        [
          pluginPackageNameOf(SERVICE, '0.0.0-beta'),
          pluginManifestNameOf(SERVICE, '0.0.0-beta'),
        ].toSorted(),
      );
      expect(store.calls.filter((call) => call.includes(tag))).toEqual([
        `create-draft ${tag}`,
        `upload ${tag} ${pluginPackageNameOf(SERVICE, '0.0.0-beta')}`,
        `upload ${tag} ${pluginManifestNameOf(SERVICE, '0.0.0-beta')}`,
        `publish ${tag}`,
      ]);
      const manifest = productManifestSchema.parse(
        JSON.parse(
          (await store.downloadAsset(tag, pluginManifestNameOf(SERVICE, '0.0.0-beta'))).toString(),
        ),
      );
      expect(manifest).toMatchObject({ id: SERVICE, version: '0.0.0-beta' });

      const again = await planOf(repository, store);
      expect(Object.values(again.plugins).map((plugin) => plugin.decision)).toEqual([
        'nothing',
        'nothing',
      ]);
    },
    PIPELINE_TIMEOUT_MS,
  );

  test(
    '只改了注释：版本号涨了、构建出来指纹一样，报「不用发」，不出包、不建 release（验收 29）',
    async () => {
      const repository = repositoryWithEchoPlugins();
      const store = await fakeReleaseStore();
      const first = await planOf(repository, store);
      await publishAll(store, first, await buildAndSign(repository, first));
      changeOnAlpha(repository, 'fix: 只改注释', () => {
        appendFileSync(join(repository, SERVICE_SOURCE), '\n// 只是一句注释\n');
      });
      const plan = await planOf(repository, store);
      expect(plan.plugins[SERVICE]).toMatchObject({ decision: 'build', version: '0.0.1-beta' });
      const directoryOf = await buildAndSign(repository, plan);
      const result: unknown = JSON.parse(
        readFileSync(join(directoryOf(SERVICE), PLUGIN_BUILD_RESULT_FILE), 'utf8'),
      );
      expect(result).toEqual({
        id: SERVICE,
        fingerprint: plan.plugins[SERVICE]?.previousFingerprint,
        publish: false,
      });
      const releasesBefore = store.github.releases().length;
      expect(await publishAll(store, plan, directoryOf)).toEqual([]);
      expect(store.github.releases()).toHaveLength(releasesBefore);
    },
    PIPELINE_TIMEOUT_MS,
  );

  test(
    '签名、发布前核包：不是 plan 那个版本、构建结果换了插件、发布时没签名或签错了钥匙，都拒',
    async () => {
      const repository = repositoryWithEchoPlugins();
      const store = await fakeReleaseStore();
      const plan = await planOf(repository, store);
      const artifacts = newDirectory();
      await buildPluginRelease({ repository, plan, id: SERVICE, outDirectory: artifacts });
      const otherVersion: ReleasePlan = {
        ...plan,
        plugins: {
          ...plan.plugins,
          [SERVICE]: { ...serviceIn(plan), version: '0.0.1-beta' },
        },
      };
      await expect(
        checkPluginBuild({
          plan: otherVersion,
          id: SERVICE,
          directory: artifacts,
          publicKey: null,
        }),
        // 包名带版本号：跟 plan 的版本不一样时，产物目录里的包就是「多出来的」
      ).rejects.toThrow(`多出来的 ${pluginPackageNameOf(SERVICE, '0.0.0-beta')}`);
      // 交来的构建结果是别的插件的（目录里只有结果文件，「不用发」那种）
      const otherResult = newDirectory();
      writeFileSync(
        join(otherResult, PLUGIN_BUILD_RESULT_FILE),
        JSON.stringify({ id: SERVICE, fingerprint: 'x', publish: false }),
      );
      await expect(
        checkPluginBuild({
          plan,
          id: 'openatelier.test-echo-card',
          directory: otherResult,
          publicKey: null,
        }),
      ).rejects.toThrow('构建结果的插件 id');
      // 产物目录里多一个文件、包换成指向别处的符号链接：都拒（upload-artifact 会顺着链接传目标）
      const extra = join(artifacts, 'stolen.txt');
      writeFileSync(extra, 'x');
      await expect(
        checkPluginBuild({ plan, id: SERVICE, directory: artifacts, publicKey: null }),
      ).rejects.toThrow('多出来的 stolen.txt');
      rmSync(extra);
      const packageFile = join(artifacts, pluginPackageNameOf(SERVICE, '0.0.0-beta'));
      const moved = join(newDirectory(), 'real.oaplugin');
      renameSync(packageFile, moved);
      symlinkSync(moved, packageFile);
      await expect(
        checkPluginBuild({ plan, id: SERVICE, directory: artifacts, publicKey: null }),
      ).rejects.toThrow('不是普通文件');
      rmSync(packageFile);
      renameSync(moved, packageFile);
      // 构建产物原样交到发布（中间没签名）：自查本来放过官方 id 没签名的包，发布前要确实签了名
      const onlyService: ReleasePlan = {
        ...plan,
        plugins: { [SERVICE]: serviceIn(plan) },
      };
      await expect(publishAll(store, onlyService, () => artifacts)).rejects.toThrow(
        '没有用软件认的那把钥匙签名',
      );
      // 签的不是软件认的那把钥匙：一样拒
      const file = join(artifacts, pluginPackageNameOf(SERVICE, '0.0.0-beta'));
      const otherKey = newTestSigningKey();
      await signPluginPackage({
        file,
        sign: (bytes) => signIndex(bytes, otherKey.privateKeyPem),
        publicKey: otherKey.publicKey,
      });
      await expect(publishAll(store, onlyService, () => artifacts)).rejects.toThrow(
        'bad-signature',
      );
      expect(store.calls).toEqual([]);
    },
    PIPELINE_TIMEOUT_MS,
  );

  test(
    '包里的构建提交不是合进来的 alpha 提交（空串、别的提交）：拒，不按前缀放过',
    async () => {
      const repository = repositoryWithEchoPlugins();
      const plan = await planOf(repository, await fakeReleaseStore());
      const service = serviceIn(plan);
      for (const commit of ['', '0123abcd']) {
        const artifacts = newDirectory();
        // 跑插件代码的构建 job 交来的东西不可信：照它会写的样子现打一个构建提交不对的包
        const packaged = await packagePlugin({
          directory: join(repository, service.directory),
          outDirectory: artifacts,
          releaseOf: () => ({
            version: service.version,
            build: { commit, committedAt: '2026-12-11T00:00:00Z' },
            changes: [],
          }),
        });
        if (!packaged.publish) {
          throw new Error('没上一次的指纹，应当要发');
        }
        rmSync(packaged.manifestFile);
        writeFileSync(
          join(artifacts, PLUGIN_BUILD_RESULT_FILE),
          JSON.stringify({ ...packaged, file: basename(packaged.file) }),
        );
        await expect(
          checkPluginBuild({ plan, id: SERVICE, directory: artifacts, publicKey: null }),
        ).rejects.toThrow('不是合进来的 alpha 提交');
      }
    },
    PIPELINE_TIMEOUT_MS,
  );

  test(
    '撤回插件的 tag：打记号、标题加「（已撤回）」；重算的总清单顶层 withdrawn.plugins 有这一版',
    async () => {
      const repository = repositoryWithEchoPlugins();
      const store = await fakeReleaseStore({ tagRepository: repository });
      const plan = await planOf(repository, store);
      await publishAll(store, plan, await buildAndSign(repository, plan));
      const tag = pluginTagOf(SERVICE, '0.0.0-beta');
      const now = new Date('2026-12-12T09:00:00.000Z');
      await withdrawRelease({ store, repository, tag, reason: '测完了', now });
      expect(store.calls).toContain(`create-tag withdrawn/${tag}`);
      expect(store.github.releases().find((release) => release.tag === tag)?.title).toBe(
        `（已撤回）${SERVICE} 0.0.0-beta`,
      );
      const index = await composeCurrentIndex({
        store,
        repository,
        githubRepository: TEST_GITHUB_REPOSITORY,
        pending: NOTHING_PENDING,
        now,
      });
      expect(index.withdrawn.plugins).toEqual({
        [SERVICE]: [{ version: '0.0.0-beta', reason: '测完了', at: expect.any(String) }],
      });
    },
    PIPELINE_TIMEOUT_MS,
  );
  test(
    '验收 30：两个回声夹具发出去，重算的总清单有它们的条目；改了再发换新版；撤回一版回到前一版，全撤回连带硬依赖它的回声卡都不进（需求 0249）',
    async () => {
      const repository = repositoryWithEchoPlugins();
      const store = await fakeReleaseStore({ tagRepository: repository });
      seedAppAtAlpha(store, repository);
      const first = await planOf(repository, store);
      await publishAll(store, first, await buildAndSign(repository, first));

      const v0 = await indexOf(store, repository);
      expect(Object.keys(v0.plugins).toSorted()).toEqual(ECHO_IDS.toSorted());
      const serviceTag = pluginTagOf(SERVICE, '0.0.0-beta');
      const packageBytes = await store.downloadAsset(
        serviceTag,
        pluginPackageNameOf(SERVICE, '0.0.0-beta'),
      );
      expect(betaOf(v0, SERVICE)).toMatchObject({
        version: '0.0.0-beta',
        tag: serviceTag,
        kind: 'system',
        hasHost: true,
        minApp: CURRENT_LEVEL_APP.version,
        files: {
          any: {
            name: pluginPackageNameOf(SERVICE, '0.0.0-beta'),
            size: packageBytes.length,
            sha256: sha256Of(packageBytes),
          },
        },
      });
      expect(betaOf(v0, CARD)).toMatchObject({
        kind: 'official',
        minApp: CURRENT_LEVEL_APP.version,
        requires: { plugins: { [SERVICE]: { minVersion: '0.0.0-beta', optional: false } } },
      });

      changeOnAlpha(repository, 'fix: 回声服务改一句说明', () => {
        const file = join(repository, SERVICE_SOURCE);
        const source = readFileSync(file, 'utf8');
        writeFileSync(file, source.replace('假装这台主机没有回声', '假装这台主机上没有回声'));
      });
      const second = await planOf(repository, store);
      expect(second.plugins[SERVICE]).toMatchObject({ decision: 'build', version: '0.0.1-beta' });
      await publishAll(store, second, await buildAndSign(repository, second));
      const v1 = await indexOf(store, repository);
      expect(betaOf(v1, SERVICE)?.version).toBe('0.0.1-beta');
      expect(betaOf(v1, CARD)?.requires.plugins).toEqual({
        [SERVICE]: { minVersion: '0.0.1-beta', optional: false },
      });

      const reason = '测完了';
      const newest = pluginTagOf(SERVICE, '0.0.1-beta');
      await withdrawRelease({ store, repository, tag: newest, reason, now: INDEX_TIME });
      const rolledBack = await indexOf(store, repository);
      expect(betaOf(rolledBack, SERVICE)?.version).toBe('0.0.0-beta');
      expect(betaOf(rolledBack, CARD)?.requires.plugins[SERVICE]?.minVersion).toBe('0.0.0-beta');

      await withdrawRelease({ store, repository, tag: serviceTag, reason, now: INDEX_TIME });
      const allWithdrawn = await indexOf(store, repository);
      expect(allWithdrawn.plugins).toEqual({});
      expect(allWithdrawn.withdrawn.plugins[SERVICE]?.map((record) => record.version)).toEqual([
        '0.0.0-beta',
        '0.0.1-beta',
      ]);
      expect(allWithdrawn.app.beta?.version).toBe(CURRENT_LEVEL_APP.version);
    },
    PIPELINE_TIMEOUT_MS,
  );

  test(
    'dry-run：签好还没发布的插件当作已发布的一起算，附件信息从包本身算，什么都不发；核不过就一个都不算、不失败（需求 0249）',
    async () => {
      const repository = repositoryWithEchoPlugins();
      const store = await fakeReleaseStore();
      seedAppAtAlpha(store, repository);
      const plan: ReleasePlan = { ...(await planOf(repository, store)), isPublishing: false };
      expect(plan.app.decision).toBe('nothing');
      const directoryOf = await buildAndSign(repository, plan);
      // 照 index job 下产物的样子：每个签名 job 的产物在以产物名命名的子目录里
      const signed = join(newDirectory(), '签好的 插件');
      for (const id of ECHO_IDS) {
        cpSync(directoryOf(id), join(signed, pluginArtifactNameOf(id)), { recursive: true });
      }
      const planFile = join(newDirectory(), 'plan.json');
      writeFileSync(planFile, JSON.stringify(plan));
      vi.stubEnv(PIPELINE_ENV.planSha256, sha256Of(readFileSync(planFile)));
      const files = { plan: planFile, appResult: undefined, signedPlugins: signed };
      const pending = await readPendingRelease({
        files,
        publicKey: key.publicKey,
        now: INDEX_TIME,
      });
      expect(pending.app).toBeUndefined();
      const callsBefore = store.calls.length;

      const index = await indexOf(store, repository, pending);
      expect(Object.keys(index.plugins).toSorted()).toEqual(ECHO_IDS.toSorted());
      const file = join(directoryOf(SERVICE), pluginPackageNameOf(SERVICE, '0.0.0-beta'));
      const bytes = readFileSync(file);
      expect(betaOf(index, SERVICE)).toMatchObject({
        publishedAt: INDEX_TIME.toISOString(),
        files: { any: { size: bytes.length, sha256: sha256Of(bytes) } },
      });
      expect(store.calls).toHaveLength(callsBefore);
      expect(
        store.github.releases().filter((release) => release.tag.startsWith('plugin-')),
      ).toEqual([]);

      // 回声卡的签名 job 没交出东西：真发布时 publish-plugins 整个失败、一个都不发，这里也一个都不算
      rmSync(join(signed, pluginArtifactNameOf(CARD)), { recursive: true });
      const broken = await readPendingRelease({ files, publicKey: key.publicKey, now: INDEX_TIME });
      expect(broken.plugins).toEqual([]);
      await expect(
        readPendingRelease({
          files: { ...files, plan: undefined },
          publicKey: key.publicKey,
          now: INDEX_TIME,
        }),
      ).rejects.toThrow('要跟 --pending-plan 一起给');
    },
    PIPELINE_TIMEOUT_MS,
  );
});

/** 照 seeds 作业定种子、写进一个新目录（需求 0268）。 */
async function seedsOf(input: {
  readonly store: FakeReleaseStore;
  readonly plan: ReleasePlan;
  readonly signedDirectoryOf: (id: string) => string;
  readonly isEveryPluginSigned?: boolean;
}) {
  const out = newDirectory();
  const seeds = await writeReleaseSeeds({
    ...input,
    releases: await input.store.list(),
    withdrawals: [],
    publicKey: key.publicKey,
    privateKeyPem: key.privateKeyPem,
    isEveryPluginSigned: input.isEveryPluginSigned ?? true,
    out,
  });
  return { seeds, out };
}

describe('〔流水线〕安装包带的插件包（需求 0268）', () => {
  test(
    '这次签了的带这次的；构建以后「不用发」的带总清单里的那一版（包跟附件一字节不差）；签名 job 没交产物就失败',
    async () => {
      const repository = repositoryWithEchoPlugins('canvas');
      const store = await fakeReleaseStore();
      const first = await planOf(repository, store);
      expect(first.seeds).toEqual([SERVICE]);
      const firstSigned = await buildAndSign(repository, first);
      const fresh = await seedsOf({ store, plan: first, signedDirectoryOf: firstSigned });
      // 种子用的是这次签的那一版、别的插件没签成：插件一个都不会发，它带不得（一审 S4）
      await expect(
        seedsOf({ store, plan: first, signedDirectoryOf: firstSigned, isEveryPluginSigned: false }),
      ).rejects.toThrow('插件一个都不会发');
      expect(fresh.seeds).toMatchObject({
        format: 1,
        app: first.app.version,
        plugins: [{ id: SERVICE, version: '0.0.0-beta', kind: 'system' }],
      });
      const freshFile = fresh.seeds.plugins[0]?.file.name ?? '';
      expect(readdirSync(fresh.out).toSorted()).toEqual(
        ['seeds.json', 'seeds.sig', freshFile].toSorted(),
      );
      await publishAll(store, first, firstSigned);

      changeOnAlpha(repository, 'fix: 只改注释', () => {
        appendFileSync(join(repository, SERVICE_SOURCE), '\n// 只是一句注释\n');
      });
      const second = await planOf(repository, store);
      expect(second.plugins[SERVICE]).toMatchObject({ decision: 'build', version: '0.0.1-beta' });
      const secondSigned = await buildAndSign(repository, second);
      const reused = await seedsOf({ store, plan: second, signedDirectoryOf: secondSigned });
      expect(reused.seeds.plugins.map(({ version }) => version)).toEqual(['0.0.0-beta']);
      // 种子用的是已经发过的那一版：别的插件没签成也照样定得出来，软件照发（开工前定的 D）
      const despiteOthers = await seedsOf({
        store,
        plan: second,
        signedDirectoryOf: secondSigned,
        isEveryPluginSigned: false,
      });
      expect(despiteOthers.seeds.plugins.map(({ version }) => version)).toEqual(['0.0.0-beta']);
      const published = await store.downloadAsset(
        pluginTagOf(SERVICE, '0.0.0-beta'),
        pluginPackageNameOf(SERVICE, '0.0.0-beta'),
      );
      expect(readFileSync(join(reused.out, freshFile)).equals(published)).toBe(true);

      await expect(
        seedsOf({ store, plan: second, signedDirectoryOf: (id) => join(newDirectory(), id) }),
      ).rejects.toThrow('签名 job 却没交产物');
    },
    PIPELINE_TIMEOUT_MS,
  );
});
