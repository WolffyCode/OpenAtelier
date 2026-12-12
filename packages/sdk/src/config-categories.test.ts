import { resolveConfig } from '@openatelier/config';
import { describe, expect, test } from 'vitest';
import { appearanceConfig, generalConfig, keybindingsConfig } from './config-categories.ts';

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

describe('appearance（需求 0103）', () => {
  test('什么都没写：深色，界面 14、内容 14、代码 12（需求 0154），字体用默认栈', () => {
    expect(resolveConfig(appearanceConfig, {})).toEqual({
      theme: 'openatelier.core/dark',
      uiFont: '',
      uiFontSize: 14,
      contentFontSize: 14,
      codeFont: '',
      codeFontSize: 12,
    });
  });

  test('文件里写了的字号照用：以前的默认 16、14 写进了文件的，改了默认也不动（需求 0154）', () => {
    expect(resolveConfig(appearanceConfig, { uiFontSize: 16, codeFontSize: 14 })).toMatchObject({
      uiFontSize: 16,
      codeFontSize: 14,
    });
  });

  test('越界、不是整数、类型不对的项只这一项用默认，不夹到范围里', () => {
    const resolved = resolveConfig(appearanceConfig, {
      theme: 'system',
      uiFontSize: 30,
      contentFontSize: 13.5,
      codeFontSize: '13',
      uiFont: 'Inter',
    });
    expect(resolved).toMatchObject({
      theme: 'system',
      uiFontSize: 14,
      contentFontSize: 14,
      codeFontSize: 12,
      uiFont: 'Inter',
    });
    expect(resolveConfig(appearanceConfig, { uiFontSize: 10, codeFontSize: 22 })).toMatchObject({
      uiFontSize: 10,
      codeFontSize: 22,
    });
  });
});
