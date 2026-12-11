import { LIGHT_THEME_ID, type JsonValue } from '@openatelier/sdk';
import { createMemoryConfig, createTestAppearance, createTestTheme } from '@openatelier/testkit';
import { expect, test } from 'vitest';
import { mermaidThemeOf } from './mermaid-picture.ts';

function appearanceWith(values: Readonly<Record<string, JsonValue>>) {
  const config = createMemoryConfig();
  config.write('appearance', values);
  return createTestAppearance({ config });
}

test('图的颜色取现在的主题：底跟面板一样，节点跟卡片底一样，字是正文色；字号跟内容字号', () => {
  const dark = mermaidThemeOf(appearanceWith({}).appearance.current());
  expect(dark.isDark).toBe(true);
  expect(dark.variables).toMatchObject({
    background: '#1e2227',
    primaryColor: '#282c34',
    primaryTextColor: '#fafafa',
    fontSize: '14px',
  });

  const light = mermaidThemeOf(
    appearanceWith({ theme: LIGHT_THEME_ID, contentFontSize: 17 }).appearance.current(),
  );
  expect(light.isDark).toBe(false);
  expect(light.variables).toMatchObject({
    background: '#f6f8fa',
    primaryColor: '#ffffff',
    primaryTextColor: '#1f2328',
    fontSize: '17px',
  });
});

test('混出来的、带透明度的颜色都先交给浏览器算成 Mermaid 认得的十六进制', () => {
  const theme = createTestTheme('alice.tints/dusk', 'dark');
  const tinted = {
    ...theme,
    colors: { ...theme.colors, island: 'rgb(255 255 255 / 50%)', warning: '#ff0000' },
  };
  const config = createMemoryConfig();
  config.write('appearance', { theme: tinted.id });
  const { themes, appearance } = createTestAppearance({ config });
  themes.register(tinted);
  const { variables } = mermaidThemeOf(appearance.current());

  expect(variables['primaryColor']).toBe('#ffffff80');
  for (const name of ['secondaryColor', 'noteBkgColor', 'noteBorderColor']) {
    expect(variables[name]).toMatch(/^#[\da-f]{6}(?:[\da-f]{2})?$/u);
  }
});
