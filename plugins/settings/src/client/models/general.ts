import {
  defineModel,
  generalConfig,
  LOCALES,
  STARTUP_CANVASES,
  z,
  type ConfigChange,
  type ConfigProblem,
  type Context,
  type Locale,
  type StartupCanvas,
} from '@openatelier/sdk';
import { NOTHING_REVEALED, revealCommand, revealRow, type RevealedRow } from './revealed-row.ts';
import { saveFailureOf, type SaveFailure } from './saving.ts';

/** 「通用」里的各行；搜索跳过来时提示里写的就是它们。 */
export const GENERAL_ROWS = {
  language: 'language',
  startup: 'startup',
  version: 'version',
  license: 'license',
} as const;

/** 语言的选项：跟随系统，或者定成一种。 */
export const LANGUAGE_CHOICES = ['system', ...LOCALES] as const;

/** 语言选了什么，见 {@link LANGUAGE_CHOICES}。 */
export type LanguageChoice = 'system' | Locale;

/** 「通用」显示什么。 */
interface GeneralState {
  readonly language: LanguageChoice;
  readonly startup: StartupCanvas;
  /** 还没发过版时是 `null`。 */
  readonly version: string | null;
  readonly license: string;
  readonly revealed: RevealedRow;
  /** 配置文件里写错的地方。 */
  readonly problems: readonly ConfigProblem[];
  /** 最近一次没改成的原因；改成了是 `null`。 */
  readonly failure: SaveFailure | null;
}

const UNRELEASED_VERSION = '0.0.0';
const LICENSE = 'Apache-2.0';
const DEFAULT_STARTUP: StartupCanvas = 'last-canvas';

function configuredIn(ctx: Context): Pick<GeneralState, 'language' | 'startup' | 'problems'> {
  const { language, startup } = ctx.config.get(generalConfig);
  return { language: language ?? 'system', startup, problems: ctx.config.problems(generalConfig) };
}

/** 选的就是默认的：从配置里去掉这一项，以后默认变了也跟着变。 */
function changeOf(path: string, value: string, defaultValue: string): ConfigChange {
  return value === defaultValue
    ? { op: 'remove', path: [path] }
    : { op: 'set', path: [path], value };
}

const GENERAL_COMMANDS = {
  reveal: revealCommand,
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
} as const;

/** 「通用」的模型；`appVersion` 是程序的版本号，由入口给。 */
export function createGeneralModel(appVersion: string) {
  return defineModel({
    type: 'openatelier.settings/general',
    params: z.object({}),
    commands: GENERAL_COMMANDS,
    create(ctx: Context, _params: Record<string, never>) {
      const state: GeneralState = {
        ...configuredIn(ctx),
        version: appVersion === UNRELEASED_VERSION ? null : appVersion,
        license: LICENSE,
        revealed: NOTHING_REVEALED,
        failure: null,
      };
      const save = async (change: ConfigChange): Promise<SaveFailure | null> => {
        try {
          await ctx.config.update(generalConfig, [change]);
          return null;
        } catch (error) {
          ctx.logger('settings').warn('「通用」没改成', error);
          return saveFailureOf(error);
        }
      };
      return {
        state,
        commands: {
          reveal: ({ hints }, { getState, setState }) => {
            const revealed = revealRow(getState().revealed, hints);
            setState({ ...getState(), revealed });
          },
          setLanguage: async ({ language }, { getState, setState }) => {
            const failure = await save(changeOf('language', language, 'system'));
            setState({ ...getState(), failure });
          },
          setStartup: async ({ startup }, { getState, setState }) => {
            const failure = await save(changeOf('startup', startup, DEFAULT_STARTUP));
            setState({ ...getState(), failure });
          },
        },
        start: (self) => {
          const update = (): void => self.setState({ ...self.getState(), ...configuredIn(ctx) });
          self.signal.onCancel(ctx.config.watch(generalConfig, update));
        },
      };
    },
  });
}
