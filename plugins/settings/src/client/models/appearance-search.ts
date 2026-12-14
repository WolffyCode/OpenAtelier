import {
  SYSTEM_THEME,
  type AppearanceValues,
  type DisplayText,
  type AppearanceApi,
} from '@openatelier/sdk';
import type { SettingsSearchItem } from '../registry/settings-definitions.ts';
import { messages } from '../messages.ts';
import { FONT_CANDIDATES } from '../views/font-choices.ts';
import {
  isSuspendedTheme,
  themeTilesOf,
  type FontNameItem,
  type FontSizeItem,
  type ThemeTile,
} from './appearance.ts';
import { FONT_CHOICE_KIND } from './fonts.ts';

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
    detail: sizeText(values[item]),
    path: [],
    hints: { row: item },
  };
}

function tileTitle(tile: ThemeTile): DisplayText {
  return tile.type === 'system' ? messages.ref('themeSystem') : tile.theme.title;
}

// 一格主题右边写：正在用、暂时停用，别的不写
function tileDetail(tile: ThemeTile, values: AppearanceValues): DisplayText | undefined {
  if (tile.value === values.theme) {
    return messages.ref('themeInUse');
  }
  return isSuspendedTheme(tile.value) ? messages.ref('themeSuspended') : undefined;
}

/**
 * 「外观」第一层能搜到主题，右边写现在用的；主题那一排每一格（深色、浅色、跟随系统、插件的）也各是一项（需求 0300）。点了都滚到
 * 那一排、亮一下（需求 0104）。
 */
export function appearanceSearchItems(
  values: AppearanceValues,
  appearance: Pick<AppearanceApi, 'themes'>,
): readonly SettingsSearchItem[] {
  const theme: SettingsSearchItem = {
    title: messages.ref('themePanel'),
    detail: themeText(values, appearance),
    path: [],
    hints: { row: 'theme' },
  };
  const tiles = themeTilesOf(appearance.themes()).map((tile): SettingsSearchItem => ({
    title: tileTitle(tile),
    under: messages.ref('themePanel'),
    detail: tileDetail(tile, values),
    path: [],
    hints: { row: 'theme' },
  }));
  return [theme, ...tiles];
}

// 挑字体那一层的每个候选：开到那一层、亮那一个（需求 0300，设置稿第 5 节）
function candidateItems(values: AppearanceValues, item: FontNameItem): SettingsSearchItem[] {
  return FONT_CANDIDATES[item].map((candidate) => ({
    title: candidate.label,
    under: messages.ref(item),
    detail: candidate.value === values[item] ? messages.ref('fontChosen') : undefined,
    path: [{ kind: FONT_CHOICE_KIND, target: { item } }],
    hints: { row: candidate.value },
  }));
}

/** 「外观 › 字体」五项字体字号都能搜到，右边写现在用的；点了开到这个子页、滚到那一行（需求 0287）。每个候选字体也是一项（需求 0300）。 */
export function fontsSearchItems(values: AppearanceValues): readonly SettingsSearchItem[] {
  return [
    {
      title: messages.ref('uiFont'),
      detail: fontText(values.uiFont, messages.ref('uiFontDefault')),
      path: [],
      hints: { row: 'uiFont' },
    },
    sizeItem(values, 'uiFontSize'),
    sizeItem(values, 'contentFontSize'),
    {
      title: messages.ref('codeFont'),
      detail: fontText(values.codeFont, messages.ref('codeFontDefault')),
      path: [],
      hints: { row: 'codeFont' },
    },
    sizeItem(values, 'codeFontSize'),
    ...candidateItems(values, 'uiFont'),
    ...candidateItems(values, 'codeFont'),
  ];
}
