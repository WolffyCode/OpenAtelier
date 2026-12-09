import { resolveConfig } from '@openatelier/config';
import { appearanceConfig, THEME_COLOR_NAMES, TEXT_SIZE_NAMES } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { appearanceStyleText } from './appearance-style.ts';
import { BUILT_IN_THEMES } from './built-in-themes.ts';
import { resolveAppearance } from './resolve-appearance.ts';

const byId = new Map(BUILT_IN_THEMES.map((theme) => [theme.id, theme]));

function styleFor(theme: string) {
  return appearanceStyleText(
    resolveAppearance({
      values: resolveConfig(appearanceConfig, { theme }),
      themeOf: (id) => byId.get(id),
      systemKind: 'dark',
      kindOf: () => undefined,
    }),
  );
}

describe('外观拼成一整段 :root（需求 0103）', () => {
  test('有 color-scheme、每个颜色和阴影、两个字族、每个字号、两档行高', () => {
    const text = styleFor('openatelier.core/light');
    expect(text.startsWith(':root{color-scheme:light;')).toBe(true);
    for (const name of THEME_COLOR_NAMES) {
      expect(text).toContain(`--oa-${name}:`);
    }
    for (const name of TEXT_SIZE_NAMES) {
      expect(text).toContain(`--oa-text-${name}:`);
    }
    expect(text).toContain('--oa-shadow-pop:');
    expect(text).toContain('--oa-font-code:Monaco');
    expect(text).toContain('--oa-row-compact:23px;--oa-row:27px}');
  });

  test('同样的外观拼出来一模一样：重复应用不会越贴越多', () => {
    expect(styleFor('openatelier.core/dark')).toBe(styleFor('openatelier.core/dark'));
    expect(styleFor('openatelier.core/dark')).not.toBe(styleFor('openatelier.core/light'));
  });
});
