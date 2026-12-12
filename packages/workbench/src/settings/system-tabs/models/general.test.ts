import { createTestLocalHost } from '@openatelier/client-core/testing';
import { PLUGIN_API_LEVELS, RemoteError, type ConfigProblem } from '@openatelier/sdk';
import { createMemoryConfig, createTestModel } from '@openatelier/testkit';
import { describe, expect, test } from 'vitest';
import { createGeneralModel, generalSearchItems, GENERAL_ROWS } from './general.ts';

const PROBLEM: ConfigProblem = {
  kind: 'invalid',
  file: '/data/config/general.json',
  path: ['language'],
  position: { line: 2, column: 15 },
};

async function setup(version = '1.2.0-release', api = 3) {
  const config = createMemoryConfig();
  const model = await createTestModel(createGeneralModel({ version, api }), {}, { config });
  return { config, model };
}

describe('「通用」（需求 0048、0052）', () => {
  test('版本是软件的完整版本号，带通道和构建信息，原样显示（需求 0106）', async () => {
    const { model: released } = await setup();
    expect(released.getState()).toMatchObject({ version: '1.2.0-release', license: 'Apache-2.0' });
    const { model: local } = await setup('0.0.0-alpha+1a2b3c4d');
    expect(local.getState().version).toBe('0.0.0-alpha+1a2b3c4d');
  });

  test('通道和构建的提交号从完整版本号里取；插件接口级别是软件自己的（需求 0111）', async () => {
    const { model } = await setup('0.5.0-beta+1a2b3c4d', 3);
    expect(model.getState()).toMatchObject({
      channel: 'beta',
      build: '1a2b3c4d',
      api: 3,
      minApi: null,
    });
    const { model: released } = await setup();
    expect(released.getState()).toMatchObject({ channel: 'release', build: null });
  });

  test('本机 host 报了它还认最老第几级插件接口：记下来', async () => {
    const { hosts } = createTestLocalHost();
    const model = await createTestModel(
      createGeneralModel({ version: '1.2.0-release', api: 3 }),
      {},
      { config: createMemoryConfig(), hosts },
    );
    expect(model.getState().minApi).toBe(PLUGIN_API_LEVELS.page.minLevel);
  });

  test('搜得到「插件接口」；「构建」只在版本号带提交号（本机开发构建）时搜得到', () => {
    const released = generalSearchItems('1.2.0-release').map((item) => item.hints);
    expect(released).toContainEqual({ row: GENERAL_ROWS.api });
    expect(released).not.toContainEqual({ row: GENERAL_ROWS.build });
    const local = generalSearchItems('0.0.0-alpha+1a2b3c4d').map((item) => item.hints);
    expect(local).toContainEqual({ row: GENERAL_ROWS.build });
  });

  test('从搜索跳过来：记下要露出哪一行', async () => {
    const { model } = await setup();
    await model.dispatch('reveal', { target: {}, hints: { row: 'license' } });
    expect(model.getState().revealed).toEqual({ row: 'license', count: 1 });
  });

  test('没设过：语言跟随系统，打开时显示上次的画布', async () => {
    const { model } = await setup();
    expect(model.getState()).toMatchObject({ language: 'system', startup: 'last-canvas' });
  });

  test('选了就存；选回默认的就从配置里去掉', async () => {
    const { config, model } = await setup();
    await model.dispatch('setLanguage', { language: 'en' });
    await model.dispatch('setStartup', { startup: 'first-canvas' });
    expect(model.getState()).toMatchObject({ language: 'en', startup: 'first-canvas' });
    await model.dispatch('setLanguage', { language: 'system' });
    await model.dispatch('setStartup', { startup: 'last-canvas' });
    expect(model.getState()).toMatchObject({ language: 'system', startup: 'last-canvas' });
    expect(config.updates.flatMap(({ changes }) => changes)).toEqual([
      { op: 'set', path: ['language'], value: 'en' },
      { op: 'set', path: ['startup'], value: 'first-canvas' },
      { op: 'remove', path: ['language'] },
      { op: 'remove', path: ['startup'] },
    ]);
  });

  test('手改了文件、文件里有写错的：跟着变；卡收掉就不再听', async () => {
    const { config, model } = await setup();
    config.write('general', { language: 'zh-CN' });
    expect(model.getState().language).toBe('zh-CN');
    config.setProblems('general', [PROBLEM]);
    expect(model.getState().problems).toEqual([PROBLEM]);
    config.setProblems('general', []);
    expect(model.getState().problems).toEqual([]);
    const last = model.getState();
    await model.dispose();
    config.write('general', { language: 'en' });
    expect(model.getState()).toBe(last);
  });

  test('没改成：值不变，说出为什么；下一次改成了就没了', async () => {
    const { config, model } = await setup();
    config.failNextUpdate(new RemoteError({ code: 'UNAVAILABLE', message: '没连上' }));
    await model.dispatch('setLanguage', { language: 'en' });
    expect(model.getState()).toMatchObject({ language: 'system', failure: 'offline' });
    config.failNextUpdate(new RemoteError({ code: 'CONFLICT', message: '文件坏了' }));
    await model.dispatch('setLanguage', { language: 'en' });
    expect(model.getState().failure).toBe('file');
    await model.dispatch('setLanguage', { language: 'en' });
    expect(model.getState()).toMatchObject({ language: 'en', failure: null });
  });
});
