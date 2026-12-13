import { RemoteError, type ConfigProblem } from '@openatelier/sdk';
import {
  createMemoryConfig,
  createRecordingClipboard,
  createTestModel,
} from '@openatelier/testkit';
import { describe, expect, test } from 'vitest';
import {
  createGeneralModel,
  generalSearchItems,
  GENERAL_ROWS,
  isChangedGeneralItem,
} from './general.ts';

const PROBLEM: ConfigProblem = {
  kind: 'invalid',
  file: '/data/config/general.json',
  path: ['language'],
  position: { line: 2, column: 15 },
};

async function setup() {
  const config = createMemoryConfig();
  const model = await createTestModel(createGeneralModel(), {}, { config });
  return { config, model };
}

describe('「通用」（需求 0048、0052）', () => {
  test('搜得到语言、打开时显示；版本那几行在「关于」（需求 0288）', () => {
    expect(generalSearchItems().map((item) => item.hints)).toEqual([
      { row: GENERAL_ROWS.language },
      { row: GENERAL_ROWS.startup },
    ]);
  });

  test('从搜索跳过来：记下要露出哪一行', async () => {
    const { model } = await setup();
    await model.dispatch('reveal', { target: {}, hints: { row: 'language' } });
    expect(model.getState().revealed).toEqual({ row: 'language', count: 1 });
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

  test('改过（需求 0287）：跟配置声明里的默认比；恢复默认一次去掉几项', async () => {
    const { config, model } = await setup();
    expect(isChangedGeneralItem(model.getState(), 'language')).toBe(false);
    config.write('general', { language: 'en', startup: 'first-canvas' });
    expect(isChangedGeneralItem(model.getState(), 'language')).toBe(true);
    expect(isChangedGeneralItem(model.getState(), 'startup')).toBe(true);
    await model.dispatch('resetItems', { items: ['language', 'startup'] });
    expect(config.updates.at(-1)?.changes).toEqual([
      { op: 'remove', path: ['language'] },
      { op: 'remove', path: ['startup'] },
    ]);
    expect(model.getState()).toMatchObject({ language: 'system', startup: 'last-canvas' });
  });

  test('拷贝配置项名（需求 0287）：拷进页面的剪贴板；没有剪贴板就不拷', async () => {
    const clipboard = createRecordingClipboard();
    const model = await createTestModel(
      createGeneralModel(),
      {},
      { config: createMemoryConfig(), clipboard: clipboard.clipboard },
    );
    await model.dispatch('copyConfigKey', { key: 'general.language' });
    expect(clipboard.writes).toEqual(['general.language']);
    const { model: withoutClipboard } = await setup();
    await expect(
      withoutClipboard.dispatch('copyConfigKey', { key: 'general.language' }),
    ).resolves.toBeUndefined();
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
