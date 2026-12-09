import {
  appearanceConfig,
  DARK_THEME_ID,
  LIGHT_THEME_ID,
  RemoteError,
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
import {
  appearanceModel,
  clampFontSize,
  hasProblemAt,
  isChangedItem,
  themeTilesOf,
} from './appearance.ts';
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
  const model = await createTestModel(
    appearanceModel,
    {},
    { config, themes: services.themes, appearance: services.appearance },
  );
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

  test('字体存清洗过的那串；清空就是默认，从配置里去掉', async () => {
    const { config, model } = await setup();
    await model.dispatch('setFont', { item: 'codeFont', font: " 'JetBrains Mono', Menlo;{}\n" });
    expect(model.getState().values.codeFont).toBe("'JetBrains Mono', Menlo");
    expect(model.getState().appearance.fonts.code).toMatch(/^'JetBrains Mono', Menlo, Monaco/);
    await model.dispatch('setFont', { item: 'codeFont', font: '  ' });
    expect(changesOf(config)).toEqual([
      { op: 'set', path: ['codeFont'], value: "'JetBrains Mono', Menlo" },
      { op: 'remove', path: ['codeFont'] },
    ]);
  });

  test('字号存了马上算出新的字阶和行高；选回默认从配置里去掉', async () => {
    const { config, model } = await setup();
    await model.dispatch('setFontSize', { item: 'uiFontSize', size: 13 });
    expect(model.getState().appearance.text).toMatchObject({ xs: 10, sm: 11, base: 13, lg: 15 });
    expect(model.getState().appearance.rows).toEqual({ compact: 22, regular: 26 });
    await model.dispatch('setFontSize', { item: 'uiFontSize', size: 14 });
    expect(changesOf(config)).toEqual([
      { op: 'set', path: ['uiFontSize'], value: 13 },
      { op: 'remove', path: ['uiFontSize'] },
    ]);
  });

  test('字号不在范围里：命令报错，什么都不存', async () => {
    const { config, model } = await setup();
    await expect(model.dispatch('setFontSize', { item: 'codeFontSize', size: 23 })).rejects.toThrow(
      '不在能设的范围里',
    );
    expect(config.updates).toEqual([]);
    expect(clampFontSize('codeFontSize', 23)).toBe(22);
    expect(clampFontSize('uiFontSize', 9)).toBe(10);
    expect(clampFontSize('contentFontSize', 15)).toBe(15);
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

  test('没改成：值不变，说出为什么；下一次改成了就没了', async () => {
    const { config, model } = await setup();
    config.failNextUpdate(new RemoteError({ code: 'UNAVAILABLE', message: '没连上' }));
    await model.dispatch('setFontSize', { item: 'uiFontSize', size: 18 });
    expect(model.getState()).toMatchObject({ failure: 'offline' });
    expect(model.getState().values.uiFontSize).toBe(14);
    await model.dispatch('setFontSize', { item: 'uiFontSize', size: 18 });
    expect(model.getState()).toMatchObject({ failure: null });
  });

  test('从搜索跳过来：记下要露出哪一行；卡收掉就不再听', async () => {
    const { config, model } = await setup();
    await model.dispatch('reveal', { target: {}, hints: { row: 'codeFont' } });
    expect(model.getState().revealed).toEqual({ row: 'codeFont', count: 1 });
    const last = model.getState();
    await model.dispatch('reveal', { target: {}, hints: {} });
    expect(model.getState().revealed).toEqual(last.revealed);
    await model.dispose();
    config.write('appearance', { uiFontSize: 20 });
    expect(model.getState().values.uiFontSize).toBe(14);
  });
});

describe('搜索项（需求 0104）', () => {
  test('主题和五项字体字号，右边写现在用的', async () => {
    const config = createMemoryConfig();
    const { themes } = createTestAppearance({ config });
    config.write('appearance', { theme: SYSTEM_THEME, codeFont: 'Menlo', uiFontSize: 13 });
    const items = appearanceSearchItems(config.get(appearanceConfig), themes);
    expect(items.map((item) => [item.hints, item.detail])).toEqual([
      [{ row: 'theme' }, { 'zh-CN': '跟随系统', en: 'Same as system' }],
      [{ row: 'uiFont' }, { 'zh-CN': '系统默认', en: 'System default' }],
      [{ row: 'uiFontSize' }, '13px'],
      [{ row: 'contentFontSize' }, '14px'],
      [{ row: 'codeFont' }, 'Menlo'],
      [{ row: 'codeFontSize' }, '12px'],
    ]);
    config.write('appearance', { theme: LIGHT_THEME_ID });
    const [theme] = appearanceSearchItems(config.get(appearanceConfig), themes);
    expect(theme?.detail).toEqual({ 'zh-CN': '浅色', en: 'Light' });
  });
});
