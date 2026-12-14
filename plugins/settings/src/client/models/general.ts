import {
  defineModel,
  generalConfig,
  LOCALES,
  STARTUP_CANVASES,
  z,
  type ConfigChange,
  type ConfigProblem,
  type ConfigStore,
  type Context,
  type Locale,
  type StartupCanvas,
  revealCommandOf,
} from '@openatelier/sdk';
import type { SettingsBadgeSource, SettingsSearchItem } from '../registry/settings-definitions.ts';
import { changedBadgeOf } from './changed-badge.ts';
import { messages } from '../messages.ts';
import {
  NOTHING_REVEALED,
  REVEAL_ROW_DESCRIPTION,
  revealRow,
  type RevealedRow,
} from './revealed-row.ts';
import { COPY_CONFIG_KEY_COMMAND, copyConfigKeyOf } from './config-key.ts';
import { changeOf, configSaver, type SaveFailure } from './saving.ts';

/** 「通用」里的各行；搜索跳过来时提示里写的就是它们。 */
export const GENERAL_ROWS = {
  language: 'language',
  startup: 'startup',
} as const;

/** 「通用」里的一项配置，也是页上的一行。 */
export type GeneralItem = keyof typeof GENERAL_ROWS;

const GENERAL_ITEMS = ['language', 'startup'] as const satisfies readonly GeneralItem[];

/** 「通用」里能被搜到的行，点了露出那一行。版本那几行在「关于」（需求 0288）。 */
export function generalSearchItems(): readonly SettingsSearchItem[] {
  const items = [
    { title: messages.ref('language'), row: GENERAL_ROWS.language },
    { title: messages.ref('startup'), row: GENERAL_ROWS.startup },
  ];
  return items.map(({ title, row }) => ({ title, path: [], hints: { row } }));
}

/** 语言的选项：跟随系统，或者定成一种。 */
const LANGUAGE_CHOICES = ['system', ...LOCALES] as const;

/** 语言选了什么，见 `LANGUAGE_CHOICES`。 */
export type LanguageChoice = 'system' | Locale;

/** 「通用」显示什么。 */
interface GeneralState {
  readonly language: LanguageChoice;
  readonly startup: StartupCanvas;
  readonly revealed: RevealedRow;
  /** 配置文件里写错的地方。 */
  readonly problems: readonly ConfigProblem[];
  /** 最近一次没改成的原因；改成了是 `null`。 */
  readonly failure: SaveFailure | null;
}

// 默认值由通用配置的声明给，这里只是照着算一份；语言不写就是跟随系统
const DEFAULT_STARTUP: StartupCanvas = generalConfig.schema.parse({}).startup;
const DEFAULT_LANGUAGE: LanguageChoice = 'system';

/** 这一项跟默认不一样：页上那一行标「改过」、能恢复默认。 */
export function isChangedGeneralItem(
  values: Pick<GeneralState, GeneralItem>,
  item: GeneralItem,
): boolean {
  const defaults = { language: DEFAULT_LANGUAGE, startup: DEFAULT_STARTUP };
  return values[item] !== defaults[item];
}

/** 左栏「通用」后面的蓝点（需求 0300）：有跟默认不一样的项就有，总览页那一行写改过几项。 */
export function generalBadgeSourceOf(config: ConfigStore): SettingsBadgeSource {
  return {
    get: () => {
      const { language, startup } = config.get(generalConfig);
      const values = { language: language ?? DEFAULT_LANGUAGE, startup };
      const changed = GENERAL_ITEMS.filter((item) => isChangedGeneralItem(values, item));
      return changedBadgeOf(changed.length, 'changedItems');
    },
    subscribe: (listener) => config.watch(generalConfig, listener),
  };
}

const GENERAL_TAB_NAME = '通用';

function configuredIn(ctx: Context): Pick<GeneralState, 'language' | 'startup' | 'problems'> {
  const { language, startup } = ctx.config.get(generalConfig);
  return {
    language: language ?? DEFAULT_LANGUAGE,
    startup,
    problems: ctx.config.problems(generalConfig),
  };
}

const generalParams = z.object({});

const GENERAL_COMMANDS = {
  reveal: revealCommandOf(generalParams, REVEAL_ROW_DESCRIPTION),
  copyConfigKey: COPY_CONFIG_KEY_COMMAND,
  setLanguage: {
    input: z.object({ language: z.enum(LANGUAGE_CHOICES) }),
    output: z.void(),
    describe: '换界面语言，system 是跟随系统',
    visibility: 'internal',
    risk: 'privileged',
  },
  setStartup: {
    input: z.object({ startup: z.enum(STARTUP_CANVASES) }),
    output: z.void(),
    describe: '打开应用时显示哪张画布',
    visibility: 'internal',
    risk: 'privileged',
  },
  resetItems: {
    input: z.object({ items: z.array(z.enum(GENERAL_ITEMS)).min(1) }),
    output: z.void(),
    describe: '把这几项恢复成默认：从配置文件里删掉',
    visibility: 'internal',
    risk: 'privileged',
  },
} as const;

/** 「通用」的模型：语言、打开时显示，恢复默认、拷贝配置项名。 */
export function createGeneralModel() {
  return defineModel({
    type: 'openatelier.settings/general',
    params: generalParams,
    commands: GENERAL_COMMANDS,
    create(ctx: Context, _params: Record<string, never>) {
      const state: GeneralState = {
        ...configuredIn(ctx),
        revealed: NOTHING_REVEALED,
        failure: null,
      };
      const save = configSaver(ctx, generalConfig, GENERAL_TAB_NAME);
      return {
        state,
        commands: {
          reveal: ({ hints }, { getState, setState }) => {
            const revealed = revealRow(getState().revealed, hints);
            setState({ ...getState(), revealed });
          },
          setLanguage: async ({ language }, { getState, setState }) => {
            const failure = await save([changeOf('language', language, DEFAULT_LANGUAGE)]);
            setState({ ...getState(), failure });
          },
          setStartup: async ({ startup }, { getState, setState }) => {
            const failure = await save([changeOf('startup', startup, DEFAULT_STARTUP)]);
            setState({ ...getState(), failure });
          },
          resetItems: async ({ items }, { getState, setState }) => {
            const changes = items.map((item): ConfigChange => ({ op: 'remove', path: [item] }));
            const failure = await save(changes);
            setState({ ...getState(), failure });
          },
          copyConfigKey: copyConfigKeyOf(ctx),
        },
        start: (self) => {
          const update = (): void => self.setState({ ...self.getState(), ...configuredIn(ctx) });
          self.signal.onCancel(ctx.config.watch(generalConfig, update));
        },
      };
    },
  });
}
