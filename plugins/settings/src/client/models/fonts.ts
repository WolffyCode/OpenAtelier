import {
  appearanceConfig,
  cleanFontName,
  defineModel,
  formatMessage,
  revealCommandOf,
  z,
  type AppearanceApi,
  type AppearanceValues,
  type Context,
  type LocalizedText,
} from '@openatelier/sdk';
import type { SettingsRowSummary } from '../registry/settings-definitions.ts';
import { messages } from '../messages.ts';
import {
  APPEARANCE_SHARED_COMMANDS,
  appearanceBaseOf,
  appearanceChangeOf,
  appearanceParams,
  clampFontSize,
  FONT_ITEMS,
  FONT_NAME_ITEMS,
  FONT_SIZE_ITEMS,
  isChangedItem,
  type FontNameItem,
} from './appearance.ts';
import { configSaver, type SaveFailure } from './saving.ts';
import {
  NOTHING_REVEALED,
  REVEAL_ROW_DESCRIPTION,
  revealRow,
  type RevealedRow,
} from './revealed-row.ts';

/** 挑字体那一层（需求 0287）：从「外观 › 字体」往下开，`target` 是 `{ item }`，不进左栏的树。 */
export const FONT_CHOICE_KIND = 'openatelier.settings/font-choice';

const FONTS_TAB_NAME = '外观 › 字体';

/** 「外观 › 字体」的模型（设置稿第 4.2.1 节）：五项字体字号，挑字体往下开一层。 */
export function fontsModelOf(appearance: AppearanceApi) {
  return defineModel({
    type: 'openatelier.settings/fonts',
    params: appearanceParams,
    commands: {
      ...APPEARANCE_SHARED_COMMANDS,
      setFontSize: {
        input: z.object({ item: z.enum(FONT_SIZE_ITEMS), size: z.number().int() }),
        output: z.void(),
        describe: '换界面、内容或代码的字号（像素），要在这一项的范围里',
        visibility: 'internal',
        risk: 'privileged',
      },
      chooseFont: {
        input: z.object({ item: z.enum(FONT_NAME_ITEMS) }),
        output: z.void(),
        describe: '往下开一层挑界面字体或代码字体',
        visibility: 'internal',
        risk: 'read',
      },
    },
    create(ctx: Context, _params: Record<string, never>) {
      const base = appearanceBaseOf(ctx, appearance);
      return {
        state: base.state,
        commands: {
          ...base.commands,
          setFontSize: async ({ item, size }, self) => {
            if (clampFontSize(item, size) !== size) {
              throw new Error(`${item} 是 ${String(size)}，不在能设的范围里`);
            }
            await base.saved(self, [appearanceChangeOf(item, size)]);
          },
          chooseFont: async ({ item }) => {
            await ctx.open.request({ kind: FONT_CHOICE_KIND, target: { item } });
          },
        },
        start: base.start,
      };
    },
  });
}

const fontChoiceParams = z.object({ item: z.enum(FONT_NAME_ITEMS) });

/** 挑字体那一层显示什么。 */
interface FontChoiceState {
  readonly item: FontNameItem;
  /** 配置里现在的字体；空的是默认。 */
  readonly font: string;
  readonly failure: SaveFailure | null;
  /** 搜索跳过来要亮的那个候选（`row` 是字体名，需求 0300）。 */
  readonly revealed: RevealedRow;
}

/** 挑字体那一层的模型（设置稿第 4.2.2 节）：选了马上存，留在这一层。 */
export function createFontChoiceModel() {
  return defineModel({
    type: 'openatelier.settings/font-choice',
    params: fontChoiceParams,
    identity: (state: FontChoiceState) => ({ item: state.item }),
    commands: {
      reveal: revealCommandOf(fontChoiceParams, REVEAL_ROW_DESCRIPTION),
      setFont: {
        input: z.object({ font: z.string() }),
        output: z.void(),
        describe: '换这一项的字体：几个字体名用逗号隔开，空的是默认',
        visibility: 'internal',
        risk: 'privileged',
      },
    },
    create(ctx: Context, { item }) {
      const fontIn = (): string => ctx.config.get(appearanceConfig)[item];
      const state: FontChoiceState = {
        item,
        font: fontIn(),
        failure: null,
        revealed: NOTHING_REVEALED,
      };
      const save = configSaver(ctx, appearanceConfig, FONTS_TAB_NAME);
      return {
        state,
        commands: {
          // 搜索跳过来：提示里的 row 是那个候选的字体名，滚到它、亮一下
          reveal: ({ hints }, { getState, setState }) =>
            setState({ ...getState(), revealed: revealRow(getState().revealed, hints) }),
          setFont: async ({ font }, { getState, setState }) => {
            const failure = await save([appearanceChangeOf(item, cleanFontName(font))]);
            setState({ ...getState(), failure });
          },
        },
        start: (self) => {
          const update = (): void => self.setState({ ...self.getState(), font: fontIn() });
          self.signal.onCancel(ctx.config.watch(appearanceConfig, update));
        },
      };
    },
  });
}

// 字体名写给人看的：默认写「系统默认」「默认」，自己填的写第一个字体名
function fontNameText(font: string, defaultText: LocalizedText): LocalizedText {
  const [first = font] = font.split(',');
  const name = first.trim();
  return font === '' ? defaultText : { 'zh-CN': name, en: name };
}

/**
 * 「外观」第一层「字体」那一行写的（设置稿第 4.2 节）：「系统默认 14 · 内容 14 · 默认 12」，五项有改过的那一行左边一道蓝线。
 */
export function fontsRowSummaryOf(values: AppearanceValues): SettingsRowSummary {
  const ui = fontNameText(values.uiFont, messages.ref('uiFontDefault'));
  const code = fontNameText(values.codeFont, messages.ref('codeFontDefault'));
  const template = messages.ref('fontsRowValue');
  const sizes = {
    uiSize: values.uiFontSize,
    content: values.contentFontSize,
    codeSize: values.codeFontSize,
  };
  return {
    description: messages.ref('fontsRowDescription'),
    value: {
      'zh-CN': formatMessage(template['zh-CN'], { ...sizes, ui: ui['zh-CN'], code: code['zh-CN'] }),
      en: formatMessage(template.en, { ...sizes, ui: ui.en, code: code.en }),
    },
    isChanged: FONT_ITEMS.some((item) => isChangedItem(values, item)),
  };
}
