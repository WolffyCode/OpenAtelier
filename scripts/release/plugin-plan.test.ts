import { afterEach, describe, expect, test } from 'vitest';
import { planPlugins, planSeeds } from './plugin-plan.ts';
import {
  closeFakeGitHubs,
  fakeReleaseStore,
  type FakeReleaseStore,
} from './testing/fake-release-store.ts';
import {
  commitContents,
  git,
  newRepository,
  removeTemporaryRepositories,
} from './testing/git-history.ts';
import { seedPlugin } from './testing/release-fixtures.ts';

afterEach(removeTemporaryRepositories);
afterEach(closeFakeGitHubs);

const ID = 'openatelier.test-echo';
const SOURCE = 'plugins/test-echo/src/host/index.ts';

/** alpha 上搭骨架：回声服务（源清单读得出 id）、一个没打起点标签的插件；回声服务打起点标签。返回起点那个提交。 */
function started(repository: string): string {
  const start = commitContents(repository, 'chore: 搭骨架', {
    'plugins/test-echo/plugin.json': JSON.stringify({ formatVersion: 2, id: ID }),
    [SOURCE]: 'export {};\n',
    'plugins/chat/plugin.json': JSON.stringify({ id: 'openatelier.chat' }),
  });
  git(repository, 'tag', `major/${ID}@0`);
  return start;
}

async function planAt(repository: string, store: FakeReleaseStore) {
  const alphaCommit = git(repository, 'rev-parse', 'HEAD');
  return planPlugins({ repository, alphaCommit, store, releases: await store.list() });
}

describe('plan 里每个插件的结论（需求 0247）', () => {
  test('没打起点标签的插件不在 plan 里；打了、没发过：build，没有上一次的指纹', async () => {
    const repository = newRepository();
    started(repository);
    expect(await planAt(repository, await fakeReleaseStore())).toEqual({
      [ID]: {
        decision: 'build',
        directory: 'plugins/test-echo',
        version: '0.0.0-beta',
        tag: `plugin-${ID}-v0.0.0-beta`,
        previousFingerprint: null,
      },
    });
  });

  test('这一版已经发过、之后没改到它（改的是别处）：nothing', async () => {
    const repository = newRepository();
    const start = started(repository);
    commitContents(repository, 'feat: 软件加个功能', { 'apps/host/src/feature.ts': 'x\n' });
    commitContents(repository, 'fix: 回声服务的测试', {
      'plugins/test-echo/src/host/index.test.ts': 'x\n',
    });
    const store = await fakeReleaseStore();
    seedPlugin(store, { id: ID, version: '0.0.0-beta', targetCommit: start, fingerprint: 'fp-0' });
    expect((await planAt(repository, store))[ID]).toMatchObject({
      decision: 'nothing',
      version: '0.0.0-beta',
      previousFingerprint: null,
    });
  });

  test('改到了：build，上一次的指纹取版本最高的那条（撤回的也算）', async () => {
    const repository = newRepository();
    const start = started(repository);
    commitContents(repository, 'feat: echo 加 reverse', { [SOURCE]: 'export const a = 1;\n' });
    commitContents(repository, 'fix: 改回去', { [SOURCE]: 'export {};\n' });
    const store = await fakeReleaseStore();
    seedPlugin(store, { id: ID, version: '0.0.0-beta', targetCommit: start, fingerprint: 'fp-0' });
    seedPlugin(store, { id: ID, version: '0.1.0-beta', targetCommit: start, fingerprint: 'fp-1' });
    expect((await planAt(repository, store))[ID]).toMatchObject({
      decision: 'build',
      version: '0.1.1-beta',
      tag: `plugin-${ID}-v0.1.1-beta`,
      previousFingerprint: 'fp-1',
    });
  });

  test('别的插件的 release、草稿不算这个插件发过', async () => {
    const repository = newRepository();
    const start = started(repository);
    const store = await fakeReleaseStore();
    seedPlugin(store, {
      id: 'alice.other',
      version: '0.0.0-beta',
      targetCommit: start,
      fingerprint: 'fp-x',
    });
    store.seed({
      tag: `plugin-${ID}-v0.0.0-beta`,
      targetCommit: start,
      isPrerelease: true,
      isDraft: true,
      files: {},
    });
    expect((await planAt(repository, store))[ID]?.decision).toBe('build');
  });

  test('插件目录删了，起点标签和发过的 release 都还在：不在 plan 里、不报错（需求 0295）', async () => {
    const repository = newRepository();
    const start = started(repository);
    git(repository, 'rm', '--quiet', '-r', 'plugins/test-echo');
    git(repository, 'commit', '--quiet', '-m', 'chore: 删掉这个插件');
    const store = await fakeReleaseStore();
    seedPlugin(store, { id: ID, version: '0.0.0-beta', targetCommit: start, fingerprint: 'fp-0' });
    seedPlugin(store, { id: ID, version: '0.0.1-beta', targetCommit: start, fingerprint: 'fp-1' });
    expect(await planAt(repository, store)).toEqual({});
  });

  test('开始发版的插件 id 写法不对：失败（id 要拼进 tag、附件名和路径）', async () => {
    const repository = newRepository();
    commitContents(repository, 'chore: 搭骨架', {
      'plugins/bad/plugin.json': JSON.stringify({ id: 'Bad.Id' }),
    });
    git(repository, 'tag', 'major/Bad.Id@0');
    await expect(planAt(repository, await fakeReleaseStore())).rejects.toThrow(
      '不是插件 id 的写法',
    );
  });

  test('版本比已发布的小、一样但附件不齐：失败，不覆盖', async () => {
    const repository = newRepository();
    const start = started(repository);
    const newer = await fakeReleaseStore();
    seedPlugin(newer, { id: ID, version: '0.2.0-beta', targetCommit: start, fingerprint: 'fp' });
    await expect(planAt(repository, newer)).rejects.toThrow('比已发布的最高版本 0.2.0-beta 小');
    const incomplete = await fakeReleaseStore();
    seedPlugin(incomplete, {
      id: ID,
      version: '0.0.0-beta',
      targetCommit: start,
      fingerprint: 'fp',
      hasManifest: false,
    });
    await expect(planAt(repository, incomplete)).rejects.toThrow('附件不齐');
  });
});

describe('要进安装包的插件（需求 0268）', () => {
  const CANVAS = 'openatelier.canvas';

  function withCanvas(repository: string, kind = 'system'): void {
    commitContents(repository, 'feat: 画布搬成插件', {
      'plugins/canvas/plugin.json': JSON.stringify({
        formatVersion: 2,
        id: CANVAS,
        kind,
        uiRole: 'canvas',
      }),
    });
  }

  test('源清单带 uiRole 的系统插件都要进；没带的、不是系统插件的不进；不手写名单', async () => {
    const repository = newRepository();
    started(repository);
    withCanvas(repository);
    git(repository, 'tag', `major/${CANVAS}@0`);
    const plans = await planAt(repository, await fakeReleaseStore());
    expect(planSeeds(repository, plans)).toEqual([CANVAS]);
  });

  test('带 uiRole 的系统插件还没打起点标签：plan 失败，写清是哪个', async () => {
    const repository = newRepository();
    started(repository);
    withCanvas(repository);
    const plans = await planAt(repository, await fakeReleaseStore());
    expect(() => planSeeds(repository, plans)).toThrow(`${CANVAS} 带 uiRole`);
  });

  test('写了 uiRole 却不是系统插件（打包检查会拦）：不当种子', async () => {
    const repository = newRepository();
    started(repository);
    withCanvas(repository, 'official');
    const plans = await planAt(repository, await fakeReleaseStore());
    expect(planSeeds(repository, plans)).toEqual([]);
  });
});
