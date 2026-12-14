import { appearanceConfig, RemoteError } from '@openatelier/sdk';
import {
  createMemoryConfig,
  createRecordingClipboard,
  createRecordingOpen,
  createTestAppearance,
  createTestModel,
} from '@openatelier/testkit';
import { describe, expect, test } from 'vitest';
import { clampFontSize } from './appearance.ts';
import { fontsSearchItems } from './appearance-search.ts';
import {
  createFontChoiceModel,
  FONT_CHOICE_KIND,
  fontsModelOf,
  fontsRowSummaryOf,
} from './fonts.ts';

async function setup() {
  const config = createMemoryConfig();
  const services = createTestAppearance({ config });
  const { open, requests } = createRecordingOpen();
  const clipboard = createRecordingClipboard();
  const model = await createTestModel(
    fontsModelOf(services.api),
    {},
    { config, open, clipboard: clipboard.clipboard },
  );
  return { config, model, requests, clipboard, ...services };
}

function changesOf(config: ReturnType<typeof createMemoryConfig>) {
  return config.updates.flatMap(({ changes }) => changes);
}

describe('「外观 › 字体」的模型（需求 0287）', () => {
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

  test('挑字体往下开一层，target 写是哪一项', async () => {
    const { model, requests } = await setup();
    await model.dispatch('chooseFont', { item: 'codeFont' });
    expect(requests).toEqual([{ kind: FONT_CHOICE_KIND, target: { item: 'codeFont' } }]);
  });

  test('拷贝配置项名：拷进页面的剪贴板', async () => {
    const { model, clipboard } = await setup();
    await model.dispatch('copyConfigKey', { key: 'appearance.codeFontSize' });
    expect(clipboard.writes).toEqual(['appearance.codeFontSize']);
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
    await model.dispose();
    config.write('appearance', { uiFontSize: 20 });
    expect(model.getState().values.uiFontSize).toBe(14);
  });
});

describe('挑字体那一层的模型（需求 0287）', () => {
  test('存清洗过的那串，选「默认」从配置里去掉；配置变了跟着变', async () => {
    const config = createMemoryConfig();
    const model = await createTestModel(createFontChoiceModel(), { item: 'codeFont' }, { config });
    expect(model.getState()).toMatchObject({ item: 'codeFont', font: '' });
    await model.dispatch('setFont', { font: " 'JetBrains Mono', Menlo;{}\n" });
    expect(model.getState().font).toBe("'JetBrains Mono', Menlo");
    await model.dispatch('setFont', { font: '' });
    expect(changesOf(config)).toEqual([
      { op: 'set', path: ['codeFont'], value: "'JetBrains Mono', Menlo" },
      { op: 'remove', path: ['codeFont'] },
    ]);
    config.write('appearance', { codeFont: 'Menlo' });
    expect(model.getState().font).toBe('Menlo');
  });
});

describe('「字体」那一行和搜索项（需求 0287）', () => {
  test('那一行写现在的字体字号，五项有改过的才标改过', () => {
    const config = createMemoryConfig();
    const defaults = fontsRowSummaryOf(config.get(appearanceConfig));
    expect(defaults.value).toEqual({
      'zh-CN': '系统默认 14 · 内容 14 · 默认 12',
      en: 'System default 14 · Content 14 · Default 12',
    });
    expect(defaults.isChanged).toBe(false);
    config.write('appearance', { codeFont: 'Menlo, monospace', contentFontSize: 16 });
    const changed = fontsRowSummaryOf(config.get(appearanceConfig));
    expect(changed.value).toEqual({
      'zh-CN': '系统默认 14 · 内容 16 · Menlo 12',
      en: 'System default 14 · Content 16 · Menlo 12',
    });
    expect(changed.isChanged).toBe(true);
  });

  test('五项字体字号，右边写现在用的', () => {
    const config = createMemoryConfig();
    config.write('appearance', { codeFont: 'Menlo', uiFontSize: 13 });
    const items = fontsSearchItems(config.get(appearanceConfig));
    expect(items.slice(0, 5).map((item) => [item.hints, item.detail])).toEqual([
      [{ row: 'uiFont' }, { 'zh-CN': '系统默认', en: 'System default' }],
      [{ row: 'uiFontSize' }, '13px'],
      [{ row: 'contentFontSize' }, '14px'],
      [{ row: 'codeFont' }, 'Menlo'],
      [{ row: 'codeFontSize' }, '12px'],
    ]);
  });

  test('每个候选字体一项：开到挑那一项字体的那一层、亮那一个，正在用的写出来（需求 0300）', () => {
    const config = createMemoryConfig();
    config.write('appearance', { codeFont: 'Menlo' });
    const candidates = fontsSearchItems(config.get(appearanceConfig)).slice(5);
    const menlo = candidates.find((item) => item.title === 'Menlo');
    expect(menlo).toEqual({
      title: 'Menlo',
      under: { 'zh-CN': '代码字体', en: 'Code font' },
      detail: { 'zh-CN': '正在用', en: 'In use' },
      path: [{ kind: FONT_CHOICE_KIND, target: { item: 'codeFont' } }],
      hints: { row: 'Menlo' },
    });
    const pingFang = candidates.find((item) => item.title === 'PingFang SC 苹方');
    expect(pingFang).toMatchObject({
      path: [{ kind: FONT_CHOICE_KIND, target: { item: 'uiFont' } }],
      hints: { row: 'PingFang SC' },
      detail: undefined,
    });
    expect(candidates).toHaveLength(11);
  });
});
