import { appearanceStyleText, BUILT_IN_THEMES, resolveAppearance } from '@openatelier/client-core';
import { resolveConfig } from '@openatelier/config';
import { appearanceConfig, type AppearanceValues } from '@openatelier/sdk';

// 只有一份测试外观 <style>：默认的和测试改的是同一个元素，换文字不叠新的。用自己的标记，不跟页面上真的那个外观
// <style> 混：测外观运行时的用例还要数那个有几个
const TEST_APPEARANCE_MARK = 'data-openatelier-test-appearance';
const themes = new Map(BUILT_IN_THEMES.map((theme) => [theme.id, theme]));

function testAppearanceStyle(): HTMLStyleElement {
  const existing = document.head.querySelector<HTMLStyleElement>(`style[${TEST_APPEARANCE_MARK}]`);
  if (existing !== null) {
    return existing;
  }
  const style = document.createElement('style');
  style.setAttribute(TEST_APPEARANCE_MARK, '');
  document.head.prepend(style);
  return style;
}

/**
 * 按外观配置里写的 `written`（比如 `{ uiFontSize: 20 }`）给测试页面贴外观令牌，返回换回原来那份的函数（需求 0164）。
 * 值经外观运行时同一套解析和拼 `:root{…}`，系统深色：字号、行高的公式改了这里跟着变，测试不用自己抄。
 * 浏览器单测先贴着默认那份（不传就是它）；写错的项照配置的规矩当没写。
 */
export function pasteTestAppearance(written: Partial<AppearanceValues> = {}): () => void {
  const style = testAppearanceStyle();
  const previous = style.textContent;
  style.textContent = appearanceStyleText(
    resolveAppearance({
      values: resolveConfig(appearanceConfig, written),
      themeOf: (id) => themes.get(id),
      systemKind: 'dark',
      kindOf: () => undefined,
    }),
  );
  return () => {
    style.textContent = previous;
  };
}
