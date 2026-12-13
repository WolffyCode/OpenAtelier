import {
  SYSTEM_THEME,
  type AppearanceValues,
  type DisplayText,
  type AppearanceApi,
} from '@openatelier/sdk';
import type { SettingsSearchItem } from '../registry/settings-definitions.ts';
import { messages } from '../messages.ts';
import type { FontSizeItem } from './appearance.ts';

const PIXELS = 'px';

function sizeText(size: number): string {
  return `${String(size)}${PIXELS}`;
}

function themeText(
  values: AppearanceValues,
  appearance: Pick<AppearanceApi, 'themes'>,
): DisplayText {
  if (values.theme === SYSTEM_THEME) {
    return messages.ref('themeSystem');
  }
  return appearance.themes().find((theme) => theme.id === values.theme)?.title ?? values.theme;
}

function fontText(font: string, defaultText: DisplayText): DisplayText {
  return font === '' ? defaultText : font;
}

function sizeItem(values: AppearanceValues, item: FontSizeItem): SettingsSearchItem {
  return {
    title: messages.ref(item),
    under: messages.ref('fontPanel'),
    detail: sizeText(values[item]),
    path: [],
    hints: { row: item },
  };
}

/** 主题和五项字体字号都能搜到：「在哪」写字体的在「字体」面板，右边写现在用的；点了滚到那一行、亮一下（需求 0104）。 */
export function appearanceSearchItems(
  values: AppearanceValues,
  appearance: Pick<AppearanceApi, 'themes'>,
): readonly SettingsSearchItem[] {
  return [
    {
      title: messages.ref('themePanel'),
      detail: themeText(values, appearance),
      path: [],
      hints: { row: 'theme' },
    },
    {
      title: messages.ref('uiFont'),
      under: messages.ref('fontPanel'),
      detail: fontText(values.uiFont, messages.ref('uiFontDefault')),
      path: [],
      hints: { row: 'uiFont' },
    },
    sizeItem(values, 'uiFontSize'),
    sizeItem(values, 'contentFontSize'),
    {
      title: messages.ref('codeFont'),
      under: messages.ref('fontPanel'),
      detail: fontText(values.codeFont, messages.ref('codeFontDefault')),
      path: [],
      hints: { row: 'codeFont' },
    },
    sizeItem(values, 'codeFontSize'),
  ];
}
