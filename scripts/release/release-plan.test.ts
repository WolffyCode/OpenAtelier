import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { signIndex } from '@openatelier/host-core/release-signing';
import { newTestSigningKey } from '@openatelier/testkit/node';
import { afterEach, describe, expect, test } from 'vitest';
import { jsonFileBytes } from './json-file.ts';
import { composeIndex, readPublishedApps } from './release-index.ts';
import { decideRelease, planRelease, readReleasePlan } from './release-plan.ts';
import { changesSince } from './versions.ts';
import { APP_ENTRY_FILE, INDEX_FILE, INDEX_SIGNATURE_FILE } from './release-tags.ts';
import {
  closeFakeGitHubs,
  fakeReleaseStore,
  type FakeReleaseStore,
} from './testing/fake-release-store.ts';
import {
  alphaWithFeatureAndFix,
  commit,
  git,
  mergeBranch,
  mergeInto,
  newDirectory,
  newRepository,
  removeTemporaryRepositories,
} from './testing/git-history.ts';
import { appEntryFixture, seedApp, TEST_GITHUB_REPOSITORY } from './testing/release-fixtures.ts';

afterEach(removeTemporaryRepositories);
afterEach(closeFakeGitHubs);

const key = newTestSigningKey();

async function published(version: string, targetCommit = 'c1'): Promise<FakeReleaseStore> {
  const store = await fakeReleaseStore();
  seedApp(store, appEntryFixture(version), targetCommit);
  return store;
}

async function decide(version: string, store: FakeReleaseStore, isAncestor = true) {
  return decideRelease({
    version,
    published: await readPublishedApps(store, await store.list()),
    isAncestorOfRelease: () => isAncestor,
  });
}

describe('版本门禁', () => {
  test('没发过、或者比已发布的最高版本大：发', async () => {
    expect(await decide('0.0.0-beta', await fakeReleaseStore())).toBe('publish');
    expect(await decide('0.2.0-beta', await published('0.1.9-beta'))).toBe('publish');
  });

  test('一样、那一版的提交是这次的祖先、附件齐：软件没改', async () => {
    expect(await decide('0.1.0-beta', await published('0.1.0-beta'))).toBe('unchanged');
  });

  test('比已发布的小、一样但提交不是祖先、一样但附件不齐：失败', async () => {
    await expect(decide('0.1.0-beta', await published('0.2.0-beta'))).rejects.toThrow(
      '比已发布的最高版本 0.2.0-beta 小',
    );
    await expect(decide('0.1.0-beta', await published('0.1.0-beta'), false)).rejects.toThrow(
      '不覆盖',
    );
    const incomplete = await fakeReleaseStore();
    incomplete.seed({
      tag: 'app-v0.1.0-beta',
      targetCommit: 'c1',
      isPrerelease: true,
      files: { [APP_ENTRY_FILE]: JSON.stringify(appEntryFixture('0.1.0-beta')) },
    });
    await expect(decide('0.1.0-beta', incomplete)).rejects.toThrow('附件不齐');
  });
});

describe('变更记录', () => {
  const computed = {
    core: '0.3.1',
    majorTag: 'major/app@0',
    changes: [
      { version: '0.3.1', title: 'fix: 三', commit: 'cccccccc' },
      { version: '0.3.0', title: 'feat: 二', commit: 'bbbbbbbb' },
      { version: '0.2.0', title: 'feat: 一', commit: 'aaaaaaaa' },
    ],
  };

  test('只列比上一个 beta 新的，版本号写成完整的 beta 版本号', () => {
    expect(changesSince(computed, '0.2.0-beta')).toEqual([
      { version: '0.3.1-beta', title: 'fix: 三', commit: 'cccccccc' },
      { version: '0.3.0-beta', title: 'feat: 二', commit: 'bbbbbbbb' },
    ]);
  });

  test('没有上一个 beta 就全列，最多 50 条', () => {
    expect(changesSince(computed, undefined)).toHaveLength(3);
    const many = Array.from({ length: 60 }, (_, index) => ({
      version: `0.0.${String(60 - index)}`,
      title: 'fix: 一处',
      commit: 'dddddddd',
    }));
    const limited = changesSince({ ...computed, changes: many }, undefined);
    expect(limited).toHaveLength(50);
    expect(limited[0]?.version).toBe('0.0.60-beta');
  });
});

/** alpha 合了一个开发需求和一个修复（0.1.1），整个合进 beta；返回 alpha 现在的提交。 */
function betaWithFeatureAndFix(repository: string): string {
  const alphaHead = alphaWithFeatureAndFix(repository);
  mergeInto(repository, 'beta', 'alpha');
  return alphaHead;
}

function plan(repository: string, store: FakeReleaseStore) {
  return planRelease({
    repository,
    store,
    indexPublicKey: key.publicKey,
    githubRepository: TEST_GITHUB_REPOSITORY,
    isPublishing: true,
  });
}

/** 往假 GitHub 上放一份按现在已发布的 release 算好、签好的总清单。 */
async function seedCurrentIndex(store: FakeReleaseStore): Promise<void> {
  const apps = (await readPublishedApps(store, await store.list())).map((app) => app.entry);
  const bytes = jsonFileBytes(
    composeIndex({
      apps,
      plugins: [],
      withdrawals: [],
      sequence: 1,
      generatedAt: '2026-12-12T08:05:00.000Z',
      repository: TEST_GITHUB_REPOSITORY,
    }),
  );
  store.seed({
    tag: 'index-1',
    targetCommit: 'b',
    isPrerelease: false,
    files: { [INDEX_FILE]: bytes, [INDEX_SIGNATURE_FILE]: signIndex(bytes, key.privateKeyPem) },
  });
}

/** 软件和总清单这次的结论。 */
async function decisionsOf(pending: ReturnType<typeof plan>): Promise<string[]> {
  const result = await pending;
  return [result.app.decision, result.index];
}

describe('plan', () => {
  test('第一次发布：版本号按合进来的 alpha 提交算，变更记录从起点起全列', async () => {
    const repository = newRepository();
    const alphaHead = betaWithFeatureAndFix(repository);
    expect(await plan(repository, await fakeReleaseStore())).toEqual({
      isPublishing: true,
      alphaCommit: alphaHead,
      app: {
        decision: 'publish',
        version: '0.1.1-beta',
        tag: 'app-v0.1.1-beta',
        changes: [
          { version: '0.1.1-beta', title: 'fix: 修一处', commit: alphaHead.slice(0, 8) },
          expect.objectContaining({ version: '0.1.0-beta', title: 'feat: 加一个功能' }),
        ],
      },
      plugins: {},
      seeds: [],
      index: 'rebuild',
    });
  });

  test('变更记录只列上一个没撤回的 beta 之后的', async () => {
    const repository = newRepository();
    const alphaHead = betaWithFeatureAndFix(repository);
    const store = await fakeReleaseStore();
    seedApp(store, appEntryFixture('0.1.0-beta'), git(repository, 'rev-parse', `${alphaHead}^`));
    const result = await plan(repository, store);
    expect(result.app.decision).toBe('publish');
    expect(result.app.changes.map((change) => change.version)).toEqual(['0.1.1-beta']);
  });

  test('beta 上有自己的提交，或者合并时夹带了改动：失败', async () => {
    const repository = newRepository();
    betaWithFeatureAndFix(repository);
    commit(repository, 'fix: 直接在 beta 上改', ['apps/host/src/hotfix.ts']);
    await expect(plan(repository, await fakeReleaseStore())).rejects.toThrow('alpha 以外的提交');

    const sneaky = newRepository();
    alphaWithFeatureAndFix(sneaky);
    git(sneaky, 'switch', '--quiet', 'beta');
    git(sneaky, 'merge', '--quiet', '--no-ff', '--no-commit', 'alpha');
    writeFileSync(join(sneaky, 'apps/host/src/fix.ts'), '合并时顺手改的\n');
    git(sneaky, 'commit', '--quiet', '--all', '-m', 'chore: 把 alpha 合进 beta');
    await expect(plan(sneaky, await fakeReleaseStore())).rejects.toThrow('不一样');
  });

  test('不在 beta 上：失败', async () => {
    const repository = newRepository();
    alphaWithFeatureAndFix(repository);
    await expect(plan(repository, await fakeReleaseStore())).rejects.toThrow('只在 beta 上跑');
  });

  test('只改了文档的合并进 beta：软件没改；总清单不是最新的就只补总清单，是最新的就什么都不做', async () => {
    const repository = newRepository();
    const released = betaWithFeatureAndFix(repository);
    git(repository, 'switch', '--quiet', 'alpha');
    mergeBranch(repository, 'docs: 改说明', ['docs/releasing.md']);
    mergeInto(repository, 'beta', 'alpha');
    const store = await fakeReleaseStore();
    seedApp(store, appEntryFixture('0.1.1-beta'), released);
    expect(await decisionsOf(plan(repository, store))).toEqual(['nothing', 'rebuild']);
    await seedCurrentIndex(store);
    expect(await decisionsOf(plan(repository, store))).toEqual(['nothing', 'keep']);
  });

  test('总清单的签名核不过（钥匙重新生成过）：只补总清单，不失败', async () => {
    const repository = newRepository();
    const released = betaWithFeatureAndFix(repository);
    const store = await fakeReleaseStore();
    seedApp(store, appEntryFixture('0.1.1-beta'), released);
    await seedCurrentIndex(store);
    const rotated = await planRelease({
      repository,
      store,
      indexPublicKey: newTestSigningKey().publicKey,
      githubRepository: TEST_GITHUB_REPOSITORY,
      isPublishing: false,
    });
    expect([rotated.app.decision, rotated.index]).toEqual(['nothing', 'rebuild']);
  });

  test('写下的 plan.json 读得回来；格式不对就失败', async () => {
    const repository = newRepository();
    betaWithFeatureAndFix(repository);
    const result = await plan(repository, await fakeReleaseStore());
    const file = join(newDirectory(), 'plan.json');
    writeFileSync(file, JSON.stringify(result));
    expect(readReleasePlan(file)).toEqual(result);
    writeFileSync(file, JSON.stringify({ ...result, app: { ...result.app, decision: 'ship-it' } }));
    expect(() => readReleasePlan(file)).toThrow('不是 plan 写的格式');
  });
});
