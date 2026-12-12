import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { appEntrySchema } from '@openatelier/protocol';
import { afterEach, describe, expect, test } from 'vitest';
import { appEntryOf, publishApp } from './app-release.ts';
import {
  type PackageResult,
  readPackageResult,
  writePackageResult,
  zipBesideResult,
} from './package-result.ts';
import type { ReleasePlan } from './release-plan.ts';
import { APP_ENTRY_FILE } from './release-tags.ts';
import {
  closeFakeGitHubs,
  fakeReleaseStore,
  type FakeReleaseStore,
} from './testing/fake-release-store.ts';
import { newDirectory, removeTemporaryRepositories } from './testing/git-history.ts';
import { zipNameOf } from './testing/release-fixtures.ts';

afterEach(removeTemporaryRepositories);
afterEach(closeFakeGitHubs);

const ALPHA_COMMIT = '1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b';
const ZIP_BYTES = Buffer.from('打好的应用');
const NOW = new Date('2026-12-12T08:00:00.000Z');

const plan: ReleasePlan = {
  isPublishing: true,
  alphaCommit: ALPHA_COMMIT,
  app: {
    decision: 'publish',
    version: '0.3.1-beta',
    tag: 'app-v0.3.1-beta',
    changes: [{ version: '0.3.1-beta', title: 'fix: 卡窄时先截次要的', commit: '1a2b3c4d' }],
  },
  plugins: {},
  seeds: [],
  index: 'rebuild',
};

/** 在一个新目录里放一个假 zip 和对应的打包结果，返回打包结果文件。 */
function packaged(overrides: Partial<Omit<PackageResult, 'format'>> = {}): string {
  // 工作流的临时目录、本机的目录都可能带中文和空格
  const directory = join(newDirectory(), '打包 结果');
  mkdirSync(directory);
  const name = zipNameOf('0.3.1-beta');
  writeFileSync(join(directory, name), ZIP_BYTES);
  const resultFile = join(directory, 'result.json');
  writePackageResult(resultFile, {
    version: '0.3.1-beta',
    commit: '1a2b3c4d',
    platform: 'darwin-arm64',
    minimumOS: '13.0',
    pluginApi: { level: 2, minLevel: 2 },
    hostPluginApi: { level: 3, minLevel: 2 },
    dataFormats: { canvas: 2 },
    zip: {
      path: join('/打包机器上的', name),
      name,
      size: ZIP_BYTES.length,
      sha256: createHash('sha256').update(ZIP_BYTES).digest('hex'),
    },
    ...overrides,
  });
  return resultFile;
}

describe('打包结果', () => {
  test('写下的读得回来；zip 按文件名在结果旁边找，核大小和 sha256', () => {
    const resultFile = packaged();
    const result = readPackageResult(resultFile);
    expect(result.version).toBe('0.3.1-beta');
    expect(zipBesideResult(resultFile, result)).toBe(
      join(resultFile, '..', zipNameOf('0.3.1-beta')),
    );
    writeFileSync(join(resultFile, '..', zipNameOf('0.3.1-beta')), '传坏了');
    expect(() => zipBesideResult(resultFile, result)).toThrow('对不上');
  });

  test('zip 文件名带目录：读打包结果时就被挡下，拼不进路径', () => {
    const name = `../${zipNameOf('0.3.1-beta')}`;
    const resultFile = packaged({
      zip: {
        path: join('/打包机器上的', name),
        name,
        size: ZIP_BYTES.length,
        sha256: 'a'.repeat(64),
      },
    });
    expect(() => readPackageResult(resultFile)).toThrow('不是 package:app --result 写的格式');
  });

  test('少了对主机内核的插件接口级别：失败（这次打的包一定有，需求 0249）', () => {
    const resultFile = packaged();
    const written: unknown = JSON.parse(readFileSync(resultFile, 'utf8'));
    Reflect.deleteProperty(Object(written), 'hostPluginApi');
    writeFileSync(resultFile, JSON.stringify(written));
    expect(() => readPackageResult(resultFile)).toThrow('不是 package:app --result 写的格式');
  });

  test('格式不对就失败', () => {
    const resultFile = packaged();
    writeFileSync(resultFile, JSON.stringify({ format: 2 }));
    expect(() => readPackageResult(resultFile)).toThrow('不是 package:app --result 写的格式');
  });
});

describe('软件条目', () => {
  test('版本、tag、变更来自 plan，其余来自打包结果，合 schema', () => {
    const entry = appEntryOf({
      plan,
      result: readPackageResult(packaged()),
      publishedAt: NOW.toISOString(),
    });
    expect(appEntrySchema.parse(entry)).toEqual({
      version: '0.3.1-beta',
      commit: '1a2b3c4d',
      tag: 'app-v0.3.1-beta',
      publishedAt: '2026-12-12T08:00:00.000Z',
      minimumOS: '13.0',
      pluginApi: { level: 2, minLevel: 2 },
      hostPluginApi: { level: 3, minLevel: 2 },
      dataFormats: { canvas: 2 },
      files: {
        'darwin-arm64': {
          name: zipNameOf('0.3.1-beta'),
          size: ZIP_BYTES.length,
          sha256: createHash('sha256').update(ZIP_BYTES).digest('hex'),
        },
      },
      changes: plan.app.changes,
    });
  });

  test('打出来的不是 plan 要发的那一版、或者不是在那个 alpha 提交上打的：失败', () => {
    const publishedAt = NOW.toISOString();
    const otherVersion = readPackageResult(packaged({ version: '0.3.0-beta' }));
    expect(() => appEntryOf({ plan, result: otherVersion, publishedAt })).toThrow('plan 要发的是');
    const otherCommit = readPackageResult(packaged({ commit: '99999999' }));
    expect(() => appEntryOf({ plan, result: otherCommit, publishedAt })).toThrow('不是合进来的');
  });
});

describe('发布软件', () => {
  test('先建草稿预发布、传齐 zip 和 app-entry.json、再发布；不当 latest', async () => {
    const store = await fakeReleaseStore();
    const resultFile = packaged();
    const result = readPackageResult(resultFile);
    const workDirectory = newDirectory();
    await publishApp({
      store,
      plan,
      result,
      zipFile: zipBesideResult(resultFile, result),
      workDirectory,
      now: NOW,
    });
    expect(store.calls).toEqual([
      'create-draft app-v0.3.1-beta',
      `upload app-v0.3.1-beta ${zipNameOf('0.3.1-beta')}`,
      `upload app-v0.3.1-beta ${APP_ENTRY_FILE}`,
      'publish app-v0.3.1-beta',
    ]);
    // 标题和正文第一行的应用名跟打包出来的应用是同一个（身份表里 beta 的 appName）
    expect(store.createdDrafts[0]?.title).toBe('OpenAtelier Beta 0.3.1-beta');
    expect(store.createdDrafts[0]?.notes.split('\n')[0]).toBe('OpenAtelier Beta 0.3.1-beta');
    const [release] = store.github.releases();
    expect(release).toMatchObject({
      isDraft: false,
      isPrerelease: true,
      targetCommit: ALPHA_COMMIT,
    });
    expect(store.github.latestTag()).toBeUndefined();
    const uploaded = (await store.downloadAsset(plan.app.tag, APP_ENTRY_FILE)).toString('utf8');
    expect(JSON.parse(uploaded)).toEqual(
      JSON.parse(readFileSync(join(workDirectory, APP_ENTRY_FILE), 'utf8')),
    );
    expect(JSON.parse(uploaded).publishedAt).toBe(NOW.toISOString());
  });

  test('上次做到一半留下的同名草稿（还没有 tag）照样删得掉；已经发布过的不覆盖', async () => {
    const resultFile = packaged();
    const result = readPackageResult(resultFile);
    const publish = async (store: FakeReleaseStore) =>
      publishApp({
        store,
        plan,
        result,
        zipFile: zipBesideResult(resultFile, result),
        workDirectory: newDirectory(),
        now: NOW,
      });
    const halfDone = await fakeReleaseStore();
    halfDone.seed({
      tag: plan.app.tag,
      targetCommit: ALPHA_COMMIT,
      isPrerelease: true,
      isDraft: true,
      files: {},
    });
    // 草稿还没有 tag（GitHub 等发布时才建）：删草稿不能去删 tag，不然 gh 会报错
    expect(halfDone.github.tags()).not.toContain(plan.app.tag);
    await publish(halfDone);
    expect(halfDone.calls[0]).toBe('remove-draft app-v0.3.1-beta');
    expect(halfDone.github.releases()).toHaveLength(1);

    const done = await fakeReleaseStore();
    done.seed({ tag: plan.app.tag, targetCommit: ALPHA_COMMIT, isPrerelease: true, files: {} });
    await expect(publish(done)).rejects.toThrow('已经发布过');
    expect(done.calls).toEqual([]);
  });
});
