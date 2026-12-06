import { resolveConfig } from '@openatelier/config';
import { describe, expect, test } from 'vitest';
import { generalConfig, keybindingsConfig } from './config-categories.ts';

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
