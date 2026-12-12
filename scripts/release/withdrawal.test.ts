import { afterEach, describe, expect, test } from 'vitest';
import { composeCurrentIndex } from './index-release.ts';
import { NOTHING_PENDING } from './pending-release.ts';
import { readWithdrawals } from './release-index.ts';
import {
  closeFakeGitHubs,
  fakeReleaseStore,
  FakeReleaseStore,
} from './testing/fake-release-store.ts';
import { commit, git, newRepository, removeTemporaryRepositories } from './testing/git-history.ts';
import {
  appEntryFixture,
  seedApp,
  seedPlugin,
  TEST_GITHUB_REPOSITORY,
} from './testing/release-fixtures.ts';
import { undoWithdrawal, withdrawRelease } from './withdrawal.ts';

afterEach(removeTemporaryRepositories);
afterEach(closeFakeGitHubs);

const NOW = new Date('2026-12-12T09:00:00.789Z');
const REASON = '启动时会把画布清空';

/** 一个本地仓库（撤回记号打在这里）和假 GitHub：0.1.0-beta、0.2.0-beta 两版都发过，标题照流水线起。 */
async function released(): Promise<{
  store: FakeReleaseStore;
  repository: string;
  target: string;
}> {
  const repository = newRepository();
  const target = commit(repository, 'feat: 一个功能', ['apps/host/src/main.ts']);
  const store = await fakeReleaseStore({ tagRepository: repository });
  for (const version of ['0.1.0-beta', '0.2.0-beta']) {
    seedApp(store, appEntryFixture(version), target);
    store.github.setReleaseTitle(`app-v${version}`, `OpenAtelier Beta ${version}`);
  }
  return { store, repository, target };
}

function titleOf(store: FakeReleaseStore, tag: string): string | undefined {
  return store.github.releases().find((release) => release.tag === tag)?.title;
}

function indexOf(store: FakeReleaseStore, repository: string) {
  return composeCurrentIndex({
    store,
    repository,
    githubRepository: TEST_GITHUB_REPOSITORY,
    pending: NOTHING_PENDING,
    now: NOW,
  });
}

describe('撤回', () => {
  test('先打附注 tag withdrawn/<tag>（说明是原因、指向 release 的目标提交），再给标题加「（已撤回）」', async () => {
    const { store, repository, target } = await released();
    await withdrawRelease({
      store,
      repository,
      tag: 'app-v0.2.0-beta',
      reason: `  ${REASON} `,
      now: NOW,
    });
    // GitHub REST（Create a tag object）写的格式是 YYYY-MM-DDTHH:MM:SSZ：到秒，毫秒去掉
    expect(store.createdTags.map((tag) => tag.at)).toEqual(['2026-12-12T09:00:00Z']);
    expect(store.calls).toEqual([
      'create-tag withdrawn/app-v0.2.0-beta',
      'set-title app-v0.2.0-beta （已撤回）OpenAtelier Beta 0.2.0-beta',
    ]);
    expect(titleOf(store, 'app-v0.2.0-beta')).toBe('（已撤回）OpenAtelier Beta 0.2.0-beta');
    expect(git(repository, 'rev-parse', 'withdrawn/app-v0.2.0-beta^{commit}')).toBe(target);
    const [withdrawal] = readWithdrawals(repository);
    expect(withdrawal).toMatchObject({ tag: 'app-v0.2.0-beta', reason: REASON });
    expect(Date.parse(withdrawal?.at ?? '')).toBe(Date.parse('2026-12-12T09:00:00Z'));
  });

  test('撤回以后重算：beta 回到上一个没撤回的版本，withdrawn.app 里有它；全撤回时是 null', async () => {
    const { store, repository } = await released();
    await withdrawRelease({ store, repository, tag: 'app-v0.2.0-beta', reason: REASON, now: NOW });
    const afterOne = await indexOf(store, repository);
    expect(afterOne.app.beta?.version).toBe('0.1.0-beta');
    expect(afterOne.withdrawn.app).toEqual([
      { version: '0.2.0-beta', reason: REASON, at: expect.any(String) },
    ]);
    await withdrawRelease({
      store,
      repository,
      tag: 'app-v0.1.0-beta',
      reason: '也不行',
      now: NOW,
    });
    const afterAll = await indexOf(store, repository);
    expect(afterAll.app.beta).toBeNull();
    expect(afterAll.withdrawn.app.map((item) => item.version)).toEqual([
      '0.1.0-beta',
      '0.2.0-beta',
    ]);
  });

  test.each([
    ['', '一行、不能是空的'],
    ['   ', '一行、不能是空的'],
    ['第一行\n第二行', '一行、不能是空的'],
  ])('原因 %j：失败，什么都不动', async (reason, message) => {
    const { store, repository } = await released();
    await expect(
      withdrawRelease({ store, repository, tag: 'app-v0.2.0-beta', reason, now: NOW }),
    ).rejects.toThrow(message);
    expect(store.calls).toEqual([]);
  });

  test('不是软件的 tag、没有这条 release、还是草稿：失败，什么都不动', async () => {
    const { store, repository, target } = await released();
    store.seed({ tag: 'index-1', targetCommit: target, isPrerelease: false, files: {} });
    store.seed({
      tag: 'app-v0.3.0-beta',
      targetCommit: target,
      isPrerelease: true,
      isDraft: true,
      files: {},
    });
    const attempt = (tag: string) =>
      withdrawRelease({ store, repository, tag, reason: REASON, now: NOW });
    await expect(attempt('index-1')).rejects.toThrow('不是软件 release 的 tag');
    await expect(attempt('withdrawn/app-v0.2.0-beta')).rejects.toThrow('不是软件 release 的 tag');
    await expect(attempt('app-v9.9.9-beta')).rejects.toThrow('不是已发布的 release');
    await expect(attempt('app-v0.3.0-beta')).rejects.toThrow('不是已发布的 release');
    expect(store.calls).toEqual([]);
  });

  test('已经用别的原因撤回过：失败，不覆盖原来的原因', async () => {
    const { store, repository } = await released();
    await withdrawRelease({ store, repository, tag: 'app-v0.2.0-beta', reason: REASON, now: NOW });
    await expect(
      withdrawRelease({ store, repository, tag: 'app-v0.2.0-beta', reason: '换个原因', now: NOW }),
    ).rejects.toThrow('已经撤回过了');
    expect(readWithdrawals(repository).map((item) => item.reason)).toEqual([REASON]);
  });

  test('改标题那一步失败：重跑同一个原因时不再打记号，只补标题', async () => {
    const repository = newRepository();
    const target = commit(repository, 'feat: 一个功能', ['apps/host/src/main.ts']);
    const github = (await fakeReleaseStore()).github;
    const failing = new FakeReleaseStore(github, {
      tagRepository: repository,
      failOn: 'set-title app-v0.1.0-beta （已撤回）OpenAtelier Beta 0.1.0-beta',
    });
    seedApp(failing, appEntryFixture('0.1.0-beta'), target);
    github.setReleaseTitle('app-v0.1.0-beta', 'OpenAtelier Beta 0.1.0-beta');
    const input = { repository, tag: 'app-v0.1.0-beta', reason: REASON, now: NOW };
    await expect(withdrawRelease({ store: failing, ...input })).rejects.toThrow('失败');
    expect(titleOf(failing, 'app-v0.1.0-beta')).toBe('OpenAtelier Beta 0.1.0-beta');

    const rerun = new FakeReleaseStore(github, { tagRepository: repository });
    await withdrawRelease({ store: rerun, ...input });
    expect(rerun.calls).toEqual([
      'set-title app-v0.1.0-beta （已撤回）OpenAtelier Beta 0.1.0-beta',
    ]);
    expect(readWithdrawals(repository).map((item) => item.reason)).toEqual([REASON]);
  });

  test('标题已经带「（已撤回）」：不重复加', async () => {
    const { store, repository } = await released();
    store.github.setReleaseTitle('app-v0.2.0-beta', '（已撤回）OpenAtelier Beta 0.2.0-beta');
    await withdrawRelease({ store, repository, tag: 'app-v0.2.0-beta', reason: REASON, now: NOW });
    expect(store.calls).toEqual(['create-tag withdrawn/app-v0.2.0-beta']);
  });

  test('打记号失败：标题不改（记号是唯一的依据，重跑时照常从头来）', async () => {
    const repository = newRepository();
    const target = commit(repository, 'feat: 一个功能', ['apps/host/src/main.ts']);
    const store = await fakeReleaseStore({
      tagRepository: repository,
      failOn: 'create-tag withdrawn/app-v0.1.0-beta',
    });
    seedApp(store, appEntryFixture('0.1.0-beta'), target);
    await expect(
      withdrawRelease({ store, repository, tag: 'app-v0.1.0-beta', reason: REASON, now: NOW }),
    ).rejects.toThrow('失败');
    expect(store.calls).toContain('create-tag withdrawn/app-v0.1.0-beta');
    expect(readWithdrawals(repository)).toEqual([]);
  });
});

describe('撤软件的一版之前核（需求 0268）', () => {
  const CANVAS = 'openatelier.canvas';

  test('会让带页面一侧的系统插件掉出总清单：拒绝、写清是哪个，什么都不动；撤别的版本照常', async () => {
    const repository = newRepository();
    const target = commit(repository, 'feat: 一个功能', ['apps/host/src/main.ts']);
    const store = await fakeReleaseStore({ tagRepository: repository });
    seedApp(store, appEntryFixture('0.1.0-beta'), target);
    seedApp(store, appEntryFixture('0.2.0-beta', { pluginApi: { level: 3, minLevel: 3 } }), target);
    // 画布要页面侧第 3 级：只有 0.2.0-beta 够
    seedPlugin(store, {
      id: CANVAS,
      version: '0.1.0-beta',
      targetCommit: target,
      fingerprint: 'fp',
      manifest: { kind: 'system', parts: ['page'], pluginApi: { page: 3 } },
    });
    const withdraw = (tag: string) =>
      withdrawRelease({ store, repository, tag, reason: REASON, now: NOW });
    await expect(withdraw('app-v0.2.0-beta')).rejects.toThrow(`${CANVAS} 0.1.0-beta`);
    expect(store.calls).toEqual([]);
    await withdraw('app-v0.1.0-beta');
    expect(store.calls).toContain('create-tag withdrawn/app-v0.1.0-beta');
  });

  test('只有后台部分的系统插件会掉出去也拒绝（一审 S3）：它不在安装包里，用户机器上会被移除', async () => {
    const repository = newRepository();
    const target = commit(repository, 'feat: 一个功能', ['apps/host/src/main.ts']);
    const store = await fakeReleaseStore({ tagRepository: repository });
    seedApp(store, appEntryFixture('0.1.0-beta'), target);
    seedApp(
      store,
      appEntryFixture('0.2.0-beta', { hostPluginApi: { level: 2, minLevel: 2 } }),
      target,
    );
    // 后台要第 2 级：只有带 hostPluginApi 的 0.2.0-beta 够
    seedPlugin(store, {
      id: 'openatelier.demo-service',
      version: '0.1.0-beta',
      targetCommit: target,
      fingerprint: 'fp',
      manifest: { kind: 'system', parts: ['host'], pluginApi: { host: 2 } },
    });
    await expect(
      withdrawRelease({ store, repository, tag: 'app-v0.2.0-beta', reason: REASON, now: NOW }),
    ).rejects.toThrow('openatelier.demo-service 0.1.0-beta');
    expect(store.calls).toEqual([]);
  });
});

describe('撤回的撤回', () => {
  test('删掉记号、标题去掉「（已撤回）」，重算以后恢复', async () => {
    const { store, repository } = await released();
    await withdrawRelease({ store, repository, tag: 'app-v0.2.0-beta', reason: REASON, now: NOW });
    await undoWithdrawal({ store, repository, tag: 'app-v0.2.0-beta' });
    expect(store.calls.slice(2)).toEqual([
      'remove-tag withdrawn/app-v0.2.0-beta',
      'set-title app-v0.2.0-beta OpenAtelier Beta 0.2.0-beta',
    ]);
    expect(readWithdrawals(repository)).toEqual([]);
    const index = await indexOf(store, repository);
    expect(index.app.beta?.version).toBe('0.2.0-beta');
    expect(index.withdrawn.app).toEqual([]);
  });

  test('记号已经删了、标题还带着「（已撤回）」（上次改标题失败）：重跑只改标题', async () => {
    const { store, repository } = await released();
    store.github.setReleaseTitle('app-v0.2.0-beta', '（已撤回）OpenAtelier Beta 0.2.0-beta');
    await undoWithdrawal({ store, repository, tag: 'app-v0.2.0-beta' });
    expect(store.calls).toEqual(['set-title app-v0.2.0-beta OpenAtelier Beta 0.2.0-beta']);
  });

  test('插件的 release 已经被「只留 10 条」删掉、记号还在：只删记号（需求 0247）', async () => {
    const { store, repository, target } = await released();
    const tag = 'plugin-openatelier.demo-card-v0.1.0-beta';
    store.seed({ tag, targetCommit: target, isPrerelease: true, files: {} });
    await withdrawRelease({ store, repository, tag, reason: REASON, now: NOW });
    await store.removePublished(tag);
    store.calls.length = 0;
    await undoWithdrawal({ store, repository, tag });
    expect(store.calls).toEqual([`remove-tag withdrawn/${tag}`]);
    expect(readWithdrawals(repository)).toEqual([]);
    await expect(undoWithdrawal({ store, repository, tag })).rejects.toThrow(
      '不是已发布的 release',
    );
  });

  test('没撤回过：失败，什么都不动', async () => {
    const { store, repository } = await released();
    await expect(undoWithdrawal({ store, repository, tag: 'app-v0.2.0-beta' })).rejects.toThrow(
      '没有撤回过',
    );
    expect(store.calls).toEqual([]);
  });
});
