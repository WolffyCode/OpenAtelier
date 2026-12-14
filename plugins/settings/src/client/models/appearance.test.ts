import {
  appearanceConfig,
  DARK_THEME_ID,
  LIGHT_THEME_ID,
  SYSTEM_THEME,
  type ConfigProblem,
  type ThemeKind,
} from '@openatelier/sdk';
import {
  createMemoryConfig,
  createTestAppearance,
  createTestModel,
  createTestTheme,
} from '@openatelier/testkit';
import { describe, expect, test } from 'vitest';
import { appearanceModelOf, hasProblemAt, isChangedItem, themeTilesOf } from './appearance.ts';
import { appearanceSearchItems } from './appearance-search.ts';

const PAPER_ID = 'alice.themes/paper';
const TOO_BIG: ConfigProblem = {
  kind: 'invalid',
  file: '/data/config/appearance.json',
  path: ['uiFontSize'],
  position: { line: 4, column: 17 },
};

async function setup(systemKind: ThemeKind = 'dark') {
  const config = createMemoryConfig();
  const services = createTestAppearance({ config, systemKind });
  const model = await createTestModel(appearanceModelOf(services.api), {}, { config });
  return { config, model, ...services };
}

function changesOf(config: ReturnType<typeof createMemoryConfig>) {
  return config.updates.flatMap(({ changes }) => changes);
}

describe('主题那一排有哪几格（需求 0104）', () => {
  test('浅色、深色、跟随系统，插件的主题排在后面', () => {
    const paper = createTestTheme(PAPER_ID, 'light');
    const { themes } = createTestAppearance({ config: createMemoryConfig() });
    const tiles = themeTilesOf([paper, ...themes.list()]);
    expect(tiles.map((tile) => tile.value)).toEqual([
      LIGHT_THEME_ID,
      DARK_THEME_ID,
      SYSTEM_THEME,
      PAPER_ID,
    ]);
    const light = themes.get(LIGHT_THEME_ID);
    const dark = themes.get(DARK_THEME_ID);
    expect(tiles[2]).toEqual({ type: 'system', value: SYSTEM_THEME, light, dark });
  });
});

describe('「外观」的模型（需求 0104）', () => {
  test('没设过：深色、字体空着、字号 14 / 14 / 12（需求 0154），什么都没改过', async () => {
    const { model } = await setup();
    const { values, appearance, tiles } = model.getState();
    expect(values).toEqual({
      theme: DARK_THEME_ID,
      uiFont: '',
      uiFontSize: 14,
      contentFontSize: 14,
      codeFont: '',
      codeFontSize: 12,
    });
    expect(appearance.theme.id).toBe(DARK_THEME_ID);
    expect(tiles.map((tile) => tile.value)).toEqual([LIGHT_THEME_ID, DARK_THEME_ID, SYSTEM_THEME]);
    const items = ['theme', 'uiFont', 'uiFontSize', 'contentFontSize', 'codeFont'] as const;
    expect(items.filter((item) => isChangedItem(values, item))).toEqual([]);
  });

  test('选浅色就存、马上在用；选回深色（默认）从配置里去掉', async () => {
    const { config, model } = await setup();
    await model.dispatch('setTheme', { theme: LIGHT_THEME_ID });
    expect(model.getState().values.theme).toBe(LIGHT_THEME_ID);
    expect(model.getState().appearance.theme.id).toBe(LIGHT_THEME_ID);
    expect(isChangedItem(model.getState().values, 'theme')).toBe(true);
    await model.dispatch('setTheme', { theme: DARK_THEME_ID });
    expect(changesOf(config)).toEqual([
      { op: 'set', path: ['theme'], value: LIGHT_THEME_ID },
      { op: 'remove', path: ['theme'] },
    ]);
  });

  test('跟随系统：用系统那种明暗的内置主题；系统换了深浅，状态跟着变', async () => {
    const { model, setSystemKind } = await setup('light');
    expect(model.getState().appearance.systemKind).toBe('light');
    await model.dispatch('setTheme', { theme: SYSTEM_THEME });
    expect(model.getState().appearance).toMatchObject({ isSystem: true, kind: 'light' });
    setSystemKind('dark');
    expect(model.getState().appearance).toMatchObject({ isSystem: true, systemKind: 'dark' });
    expect(model.getState().appearance.theme.id).toBe(DARK_THEME_ID);
  });

  test('没选跟随系统时，系统换了深浅也知道', async () => {
    const { model, setSystemKind } = await setup('dark');
    setSystemKind('light');
    expect(model.getState().appearance).toMatchObject({ isSystem: false, systemKind: 'light' });
    expect(model.getState().appearance.theme.id).toBe(DARK_THEME_ID);
  });

  test('恢复默认：一次去掉几项', async () => {
    const { config, model } = await setup();
    config.write('appearance', { uiFont: 'Inter', codeFontSize: 13, theme: LIGHT_THEME_ID });
    await model.dispatch('resetItems', { items: ['uiFont', 'codeFontSize'] });
    expect(changesOf(config)).toEqual([
      { op: 'remove', path: ['uiFont'] },
      { op: 'remove', path: ['codeFontSize'] },
    ]);
    expect(model.getState().values).toMatchObject({
      uiFont: '',
      codeFontSize: 12,
      theme: LIGHT_THEME_ID,
    });
  });

  test('手改了文件、文件里写错了：跟着变，写错的那一项是默认值、记着问题', async () => {
    const { config, model } = await setup();
    config.write('appearance', { contentFontSize: 18 });
    expect(model.getState().values.contentFontSize).toBe(18);
    expect(isChangedItem(model.getState().values, 'contentFontSize')).toBe(true);
    config.setProblems('appearance', [TOO_BIG]);
    expect(hasProblemAt(model.getState().problems, 'uiFontSize')).toBe(true);
    expect(hasProblemAt(model.getState().problems, 'codeFontSize')).toBe(false);
  });

  test('选着的插件主题卸了：先用同一种明暗的内置主题，记着那个 id，配置不动；装回来换回去', async () => {
    const { config, model, themes } = await setup();
    const unregister = themes.register(createTestTheme(PAPER_ID, 'light'));
    expect(model.getState().tiles.at(-1)?.value).toBe(PAPER_ID);
    await model.dispatch('setTheme', { theme: PAPER_ID });
    expect(model.getState().appearance.theme.id).toBe(PAPER_ID);
    await unregister();
    expect(model.getState().appearance).toMatchObject({ missingThemeId: PAPER_ID, kind: 'light' });
    expect(model.getState().appearance.theme.id).toBe(LIGHT_THEME_ID);
    expect(model.getState().values.theme).toBe(PAPER_ID);
    themes.register(createTestTheme(PAPER_ID, 'light'));
    expect(model.getState().appearance).toMatchObject({ missingThemeId: null });
    expect(changesOf(config)).toHaveLength(1);
  });
});

describe('搜索项（需求 0104）', () => {
  test('「外观」第一层：主题，右边写现在用的；主题每一格各一项，写正在用、暂时停用（需求 0300）', async () => {
    const config = createMemoryConfig();
    const { api } = createTestAppearance({ config });
    config.write('appearance', { theme: SYSTEM_THEME });
    const items = appearanceSearchItems(config.get(appearanceConfig), api);
    const inUse = { 'zh-CN': '正在用', en: 'In use' };
    const suspended = { 'zh-CN': '暂时停用', en: 'Paused for now' };
    expect(items.map((item) => [item.title, item.hints, item.detail])).toEqual([
      [
        { 'zh-CN': '主题', en: 'Theme' },
        { row: 'theme' },
        { 'zh-CN': '跟随系统', en: 'Same as system' },
      ],
      [{ 'zh-CN': '浅色', en: 'Light' }, { row: 'theme' }, suspended],
      [{ 'zh-CN': '深色', en: 'Dark' }, { row: 'theme' }, undefined],
      [{ 'zh-CN': '跟随系统', en: 'Same as system' }, { row: 'theme' }, inUse],
    ]);
    config.write('appearance', { theme: LIGHT_THEME_ID });
    const [theme] = appearanceSearchItems(config.get(appearanceConfig), api);
    expect(theme?.detail).toEqual({ 'zh-CN': '浅色', en: 'Light' });
  });
});
