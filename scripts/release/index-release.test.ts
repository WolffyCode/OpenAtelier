import { afterEach, describe, expect, test } from 'vitest';
import { composeCurrentIndex } from './index-release.ts';
import { fakeReleaseStore } from './testing/fake-release-store.ts';
import { commit, git, newRepository, removeTemporaryRepositories } from './testing/git-history.ts';
import { appEntryFixture, seedApp, TEST_GITHUB_REPOSITORY } from './testing/release-fixtures.ts';

afterEach(removeTemporaryRepositories);

const NOW = new Date('2026-12-12T08:05:00.000Z');

function repositoryWithWithdrawal(tag: string | undefined): string {
  const repository = newRepository();
  commit(repository, 'chore: 搭骨架', ['apps/host/src/main.ts']);
  if (tag !== undefined) {
    git(repository, 'tag', '-a', `withdrawn/${tag}`, '-m', '启动时会把画布清空');
  }
  return repository;
}

describe('按 GitHub 上现在的样子重算总清单', () => {
  test('读全部已发布的软件 release 和撤回记号，序号取下一个', async () => {
    const store = fakeReleaseStore();
    seedApp(store, appEntryFixture('0.1.0-beta'), 'c1');
    seedApp(store, appEntryFixture('0.2.0-beta'), 'c2');
    store.seed({ tag: 'index-4', targetCommit: 'b', isPrerelease: false, files: {} });
    const index = await composeCurrentIndex({
      store,
      repository: repositoryWithWithdrawal('app-v0.2.0-beta'),
      githubRepository: TEST_GITHUB_REPOSITORY,
      pending: undefined,
      now: NOW,
    });
    expect(index.sequence).toBe(5);
    expect(index.generatedAt).toBe(NOW.toISOString());
    expect(index.app.beta?.version).toBe('0.1.0-beta');
    expect(index.withdrawn.app.map((item) => item.version)).toEqual(['0.2.0-beta']);
  });

  test('dry-run：还没发布的这一版当作已发布的一起算', async () => {
    const store = fakeReleaseStore();
    seedApp(store, appEntryFixture('0.1.0-beta'), 'c1');
    const index = await composeCurrentIndex({
      store,
      repository: repositoryWithWithdrawal(undefined),
      githubRepository: TEST_GITHUB_REPOSITORY,
      pending: appEntryFixture('0.1.1-beta'),
      now: NOW,
    });
    expect(index.sequence).toBe(1);
    expect(index.app.beta?.version).toBe('0.1.1-beta');
  });
});
