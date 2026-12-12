import {
  appearanceConfig,
  cleanFontName,
  DARK_THEME_ID,
  defineModel,
  FONT_SIZE_LIMITS,
  LIGHT_THEME_ID,
  SYSTEM_THEME,
  z,
  type AppearanceValues,
  type ConfigChange,
  type ConfigProblem,
  type Context,
  type FontSizeLimits,
  type ResolvedAppearance,
  type ThemeDefinition,
  revealCommandOf,
  type AppearanceApi,
} from '@openatelier/sdk';
import {
  NOTHING_REVEALED,
  REVEAL_ROW_DESCRIPTION,
  revealRow,
  type RevealedRow,
} from './revealed-row.ts';
import { changeOf, configSaver, type SaveFailure } from './saving.ts';

/** 外观配置里的一项，也是页签上的一行：搜索跳过来时提示里写的就是它（需求 0104）。 */
export type AppearanceItem = keyof AppearanceValues;

const APPEARANCE_ITEMS = [
  'theme',
  'uiFont',
  'uiFontSize',
  'contentFontSize',
  'codeFont',
  'codeFontSize',
] as const satisfies readonly AppearanceItem[];

/** 「字体」面板的五项，按页签上的先后；「全部恢复默认」恢复的就是它们，不动主题。 */
export const FONT_ITEMS = [
  'uiFont',
  'uiFontSize',
  'contentFontSize',
  'codeFont',
  'codeFontSize',
] as const satisfies readonly AppearanceItem[];

const FONT_NAME_ITEMS = ['uiFont', 'codeFont'] as const satisfies readonly AppearanceItem[];

/** 填字体名的两项。 */
export type FontNameItem = (typeof FONT_NAME_ITEMS)[number];

/** 这一项填的是字体名（不是字号）。 */
export function isFontNameItem(item: AppearanceItem): item is FontNameItem {
  return FONT_NAME_ITEMS.some((each) => each === item);
}

const FONT_SIZE_ITEMS = [
  'uiFontSize',
  'contentFontSize',
  'codeFontSize',
] as const satisfies readonly AppearanceItem[];

/** 填字号的三项。 */
export type FontSizeItem = (typeof FONT_SIZE_ITEMS)[number];

/** 三个字号各自能设多大。 */
const FONT_SIZE_RANGES: Readonly<Record<FontSizeItem, FontSizeLimits>> = {
  uiFontSize: FONT_SIZE_LIMITS.ui,
  contentFontSize: FONT_SIZE_LIMITS.content,
  codeFontSize: FONT_SIZE_LIMITS.code,
};

// 默认值由外观配置的声明给，这里只是照着算一份
const DEFAULT_VALUES: AppearanceValues = appearanceConfig.schema.parse({});

/** 这一项跟默认不一样：页签上标「改过」。 */
export function isChangedItem(values: AppearanceValues, item: AppearanceItem): boolean {
  return values[item] !== DEFAULT_VALUES[item];
}

/** 配置文件里这一项写错了（手改出来的）：现在用的是默认值。 */
export function hasProblemAt(problems: readonly ConfigProblem[], item: AppearanceItem): boolean {
  return problems.some((problem) => problem.path[0] === item);
}

/** 字号框里敲的数，范围外的改成最近的边界。 */
export function clampFontSize(item: FontSizeItem, size: number): number {
  const { min, max } = FONT_SIZE_RANGES[item];
  return Math.min(max, Math.max(min, size));
}

/** 主题那一排的一格：一套登记了的主题，或者「跟随系统」（画它要浅色、深色两套）。 */
export type ThemeTile =
  | { readonly type: 'theme'; readonly value: string; readonly theme: ThemeDefinition }
  | {
      readonly type: 'system';
      readonly value: typeof SYSTEM_THEME;
      readonly light: ThemeDefinition | undefined;
      readonly dark: ThemeDefinition | undefined;
    };

const BUILT_IN_THEME_IDS: readonly string[] = [LIGHT_THEME_ID, DARK_THEME_ID];

// 界面现在只按深色打磨（需求 0157）
const SUSPENDED_THEMES: readonly string[] = [LIGHT_THEME_ID, SYSTEM_THEME];

/** 这一格在设置页暂时点不了。停的只是按钮：配置里已经选了它的照样生效。 */
export function isSuspendedTheme(value: string): boolean {
  return SUSPENDED_THEMES.includes(value);
}

function themeTileOf(theme: ThemeDefinition): ThemeTile {
  return { type: 'theme', value: theme.id, theme };
}

/**
 * 主题那一排有哪几格：浅色、深色、跟随系统，插件的主题排在后面（按 id）。跟随系统只在内置的两套之间换，
 * 挨着它们放看得出关系。
 */
export function themeTilesOf(themes: readonly ThemeDefinition[]): readonly ThemeTile[] {
  const builtIns = BUILT_IN_THEME_IDS.flatMap((id) => themes.filter((theme) => theme.id === id));
  const others = themes.filter((theme) => !BUILT_IN_THEME_IDS.includes(theme.id));
  const system: ThemeTile = {
    type: 'system',
    value: SYSTEM_THEME,
    light: themes.find((theme) => theme.id === LIGHT_THEME_ID),
    dark: themes.find((theme) => theme.id === DARK_THEME_ID),
  };
  return [...builtIns.map(themeTileOf), system, ...others.map(themeTileOf)];
}

/** 「外观」显示什么。 */
interface AppearanceTabState {
  /** 配置里现在的值；写错的项已经是默认值。 */
  readonly values: AppearanceValues;
  /** 配置文件里写错的地方。 */
  readonly problems: readonly ConfigProblem[];
  readonly tiles: readonly ThemeTile[];
  /** 现在正在用的外观：用哪套、系统是深是浅、配置里的主题在不在、字号和行高。 */
  readonly appearance: ResolvedAppearance;
  readonly revealed: RevealedRow;
  /** 最近一次没改成的原因；改成了是 `null`。 */
  readonly failure: SaveFailure | null;
}

function currentIn(
  ctx: Context,
  appearance: AppearanceApi,
): Omit<AppearanceTabState, 'revealed' | 'failure'> {
  return {
    values: ctx.config.get(appearanceConfig),
    problems: ctx.config.problems(appearanceConfig),
    tiles: themeTilesOf(appearance.themes()),
    appearance: appearance.current(),
  };
}

const APPEARANCE_TAB_NAME = '外观';

const appearanceParams = z.object({});

const APPEARANCE_COMMANDS = {
  reveal: revealCommandOf(appearanceParams, REVEAL_ROW_DESCRIPTION),
  setTheme: {
    input: z.object({ theme: z.string().min(1) }),
    output: z.void(),
    describe: '换主题：主题 id，或者 system 跟随系统',
    visibility: 'internal',
    risk: 'privileged',
  },
  setFont: {
    input: z.object({ item: z.enum(FONT_NAME_ITEMS), font: z.string() }),
    output: z.void(),
    describe: '换界面字体或代码字体：几个字体名用逗号隔开，空的是默认',
    visibility: 'internal',
    risk: 'privileged',
  },
  setFontSize: {
    input: z.object({ item: z.enum(FONT_SIZE_ITEMS), size: z.number().int() }),
    output: z.void(),
    describe: '换界面、内容或代码的字号（像素），要在这一项的范围里',
    visibility: 'internal',
    risk: 'privileged',
  },
  resetItems: {
    input: z.object({ items: z.array(z.enum(APPEARANCE_ITEMS)).min(1) }),
    output: z.void(),
    describe: '把这几项恢复成默认：从配置文件里删掉',
    visibility: 'internal',
    risk: 'privileged',
  },
} as const;

/** 「外观」的模型（需求 0104）：读写外观配置，跟着登记的主题和正在用的外观变。 */
/** 「外观」的模型；主题表和现在的外观经内核的外观门面拿（需求 0283，装的时候交进来）。 */
export function appearanceModelOf(appearance: AppearanceApi) {
  return defineModel({
    type: 'openatelier.settings/appearance',
    params: appearanceParams,
    commands: APPEARANCE_COMMANDS,
    create(ctx: Context, _params: Record<string, never>) {
      const state: AppearanceTabState = {
        ...currentIn(ctx, appearance),
        revealed: NOTHING_REVEALED,
        failure: null,
      };
      const save = configSaver(ctx, appearanceConfig, APPEARANCE_TAB_NAME);
      return {
        state,
        commands: {
          reveal: ({ hints }, { getState, setState }) => {
            const revealed = revealRow(getState().revealed, hints);
            setState({ ...getState(), revealed });
          },
          setTheme: async ({ theme }, { getState, setState }) => {
            const failure = await save([changeOf('theme', theme, DEFAULT_VALUES.theme)]);
            setState({ ...getState(), failure });
          },
          setFont: async ({ item, font }, { getState, setState }) => {
            const failure = await save([changeOf(item, cleanFontName(font), DEFAULT_VALUES[item])]);
            setState({ ...getState(), failure });
          },
          setFontSize: async ({ item, size }, { getState, setState }) => {
            if (clampFontSize(item, size) !== size) {
              throw new Error(`${item} 是 ${String(size)}，不在能设的范围里`);
            }
            const failure = await save([changeOf(item, size, DEFAULT_VALUES[item])]);
            setState({ ...getState(), failure });
          },
          resetItems: async ({ items }, { getState, setState }) => {
            const changes = items.map((item): ConfigChange => ({ op: 'remove', path: [item] }));
            const failure = await save(changes);
            setState({ ...getState(), failure });
          },
        },
        start: (self) => {
          const update = (): void =>
            self.setState({ ...self.getState(), ...currentIn(ctx, appearance) });
          const stops = [ctx.config.watch(appearanceConfig, update), appearance.subscribe(update)];
          stops.forEach((stop) => self.signal.onCancel(stop));
        },
      };
    },
  });
}
