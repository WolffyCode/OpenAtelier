import { resolveConfig } from '@openatelier/config';
import { describe, expect, test } from 'vitest';
import {
  generalConfig,
  keybindingsConfig,
  modelProvidersOf,
  modelsConfig,
} from './config-categories.ts';

describe('general', () => {
  test('什么都没写：语言跟系统（没有值），打开时显示上次的画布', () => {
    expect(resolveConfig(generalConfig, {})).toEqual({ startup: 'last-canvas' });
  });

  test('写了就用写的；不认识的值当没写', () => {
    expect(resolveConfig(generalConfig, { language: 'en', startup: 'first-canvas' })).toEqual({
      language: 'en',
      startup: 'first-canvas',
    });
    expect(resolveConfig(generalConfig, { language: 'fr', startup: 'blank' })).toEqual({
      startup: 'last-canvas',
    });
  });
});

describe('keybindings', () => {
  test('什么都没写：两个系统的覆盖表都是空的', () => {
    expect(resolveConfig(keybindingsConfig, {})).toEqual({ overrides: { mac: {}, other: {} } });
  });

  test('每个系统一张表；空数组是「不用」，Mod 也认，现在没有的 id 留着', () => {
    const mac = {
      'shell:closeTab': ['Meta+Shift+W'],
      'shell:newTab': [],
      'gone.plugin/card:search': ['Mod+F'],
    };
    expect(resolveConfig(keybindingsConfig, { overrides: { mac } })).toEqual({
      overrides: { mac, other: {} },
    });
  });

  test('一条里有一个键写错：这一条当没写，别的照常', () => {
    const mac = { 'shell:closeTab': ['Meta+J', 'Cmd+W'], 'shell:newTab': ['Meta+N'] };
    expect(resolveConfig(keybindingsConfig, { overrides: { mac } })).toEqual({
      overrides: { mac: { 'shell:newTab': ['Meta+N'] }, other: {} },
    });
  });
});

describe('models', () => {
  const glm = {
    cli: 'claude',
    label: 'GLM',
    models: [
      {
        id: 'glm-5',
        label: 'GLM 5',
        isDefault: true,
        thinkingOptions: [{ id: 'high', label: 'High', isDefault: true }],
      },
    ],
  };

  test('什么都没写：没有自己配的模型提供方', () => {
    expect(resolveConfig(modelsConfig, {})).toEqual({ providers: {} });
    expect(modelProvidersOf(resolveConfig(modelsConfig, {}))).toEqual({
      providers: {},
      skipped: [],
    });
  });

  test('一项：属于哪个 CLI、名字、模型和强度；没写的启用、没有环境变量', () => {
    const config = resolveConfig(modelsConfig, { providers: { 'my-glm': glm } });
    expect(modelProvidersOf(config)).toEqual({
      providers: { 'my-glm': { ...glm, enabled: true, env: {} } },
      skipped: [],
    });
  });

  test('写错的那一项跳过并说出原因，别的照常：id 不合规矩、少了 CLI、模型没有 id', () => {
    const config = resolveConfig(modelsConfig, {
      providers: {
        'my-glm': glm,
        Bad_Id: glm,
        'no-cli': { label: 'X' },
        'no-model-id': { ...glm, models: [{ label: '没有 id' }] },
      },
    });
    const { providers, skipped } = modelProvidersOf(config);
    expect(Object.keys(providers)).toEqual(['my-glm']);
    expect(skipped.map(({ id }) => id)).toEqual(['Bad_Id', 'no-cli', 'no-model-id']);
    expect(skipped.every(({ reason }) => reason.length > 0)).toBe(true);
  });
});
