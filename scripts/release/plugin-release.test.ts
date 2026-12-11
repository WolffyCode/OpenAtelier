/**
 * 〔流水线〕发插件（需求 0247，设计第 20.2 节验收 29、30 的流水线那半）：仓库里两个 demo 的 v1 源码拷进一个临时仓库，
 * 照流水线的顺序走 plan → 每个插件构建 → 核包、用测试钥匙签名 → 用公钥再核、发预发布 release → 撤回，都对着假 GitHub。
 */
import {
  appendFileSync,
  cpSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { signIndex } from '@openatelier/host-core/release-signing';
import { productManifestSchema } from '@openatelier/protocol';
import { afterEach, describe, expect, test } from 'vitest';
import { packagePlugin } from '../plugins/packaging.ts';
import { signPluginPackage } from '../plugins/signing.ts';
import { composeCurrentIndex } from './index-release.ts';
import { buildPluginRelease } from './plugin-build.ts';
import {
  checkPluginBuild,
  PLUGIN_BUILD_RESULT_FILE,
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
import { indexKeyFixture, TEST_GITHUB_REPOSITORY } from './testing/release-fixtures.ts';
import { withdrawRelease } from './withdrawal.ts';

afterEach(removeTemporaryRepositories);
afterEach(closeFakeGitHubs);

const REPOSITORY_ROOT = resolve(import.meta.dirname, '..', '..');
const DEMOS = { 'openatelier.demo-service': 'demo-service', 'openatelier.demo-card': 'demo-card' };
const DEMO_IDS = Object.keys(DEMOS);
const SERVICE = 'openatelier.demo-service';
const SERVICE_SOURCE = 'plugins/demo-service/src/host/index.ts';
/** 构建两个真插件，负载高时也给够。 */
const PIPELINE_TIMEOUT_MS = 120_000;

const key = indexKeyFixture();

/**
 * 临时仓库：两个 demo 的源码（node_modules 的链接拷成绝对路径，在仓库外照样找得到依赖，不入库），打两个 demo 的起点标签，
 * 合进 beta。
 */
function repositoryWithDemos(): string {
  const repository = newRepository();
  for (const directory of Object.values(DEMOS)) {
    cpSync(join(REPOSITORY_ROOT, 'plugins', directory), join(repository, 'plugins', directory), {
      recursive: true,
      verbatimSymlinks: false,
    });
  }
  writeFileSync(join(repository, '.gitignore'), 'node_modules\n');
  git(repository, 'add', '--all');
  git(repository, 'commit', '--quiet', '-m', 'chore: 搭骨架');
  for (const id of DEMO_IDS) {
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

/** plan 里演示服务那一条；没有就是测试搭错了。 */
function serviceIn(plan: ReleasePlan): PluginPlan {
  const plugin = plan.plugins[SERVICE];
  if (plugin === undefined) {
    throw new Error('plan 里没有演示服务');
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

describe('〔流水线〕发插件', () => {
  test(
    '两个 demo 的 v1：各自构建、签名，发成预发布 release，传包和产物清单，不设 latest；再跑一次什么都不用做',
    async () => {
      const repository = repositoryWithDemos();
      const store = await fakeReleaseStore();
      const plan = await planOf(repository, store);
      expect(Object.keys(plan.plugins).toSorted()).toEqual(DEMO_IDS.toSorted());
      const directoryOf = await buildAndSign(repository, plan);
      const tags = await publishAll(store, plan, directoryOf);
      expect(tags.toSorted()).toEqual(
        DEMO_IDS.map((id) => pluginTagOf(id, '0.0.0-beta')).toSorted(),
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
      const repository = repositoryWithDemos();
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
      const repository = repositoryWithDemos();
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
          id: 'openatelier.demo-card',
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
      const otherKey = indexKeyFixture();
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
      const repository = repositoryWithDemos();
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
      const repository = repositoryWithDemos();
      const store = await fakeReleaseStore({ tagRepository: repository });
      const plan = await planOf(repository, store);
      await publishAll(store, plan, await buildAndSign(repository, plan));
      const tag = pluginTagOf(SERVICE, '0.0.0-beta');
      const now = new Date('2026-12-12T09:00:00.000Z');
      await withdrawRelease({ store, repository, tag, reason: '演示完了', now });
      expect(store.calls).toContain(`create-tag withdrawn/${tag}`);
      expect(store.github.releases().find((release) => release.tag === tag)?.title).toBe(
        `（已撤回）${SERVICE} 0.0.0-beta`,
      );
      const index = await composeCurrentIndex({
        store,
        repository,
        githubRepository: TEST_GITHUB_REPOSITORY,
        pending: undefined,
        now,
      });
      expect(index.withdrawn.plugins).toEqual({
        [SERVICE]: [{ version: '0.0.0-beta', reason: '演示完了', at: expect.any(String) }],
      });
    },
    PIPELINE_TIMEOUT_MS,
  );
});
