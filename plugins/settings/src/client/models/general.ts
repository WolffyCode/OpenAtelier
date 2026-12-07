import {
  defineModel,
  generalConfig,
  LOCALES,
  parseVersion,
  STARTUP_CANVASES,
  z,
  type ConfigProblem,
  type Context,
  type Locale,
  type ReleaseChannel,
  type StartupCanvas,
} from '@openatelier/sdk';
import { NOTHING_REVEALED, revealCommand, revealRow, type RevealedRow } from './revealed-row.ts';
import { changeOf, configSaver, type SaveFailure } from './saving.ts';

/** 「通用」里的各行；搜索跳过来时提示里写的就是它们。 */
export const GENERAL_ROWS = {
  language: 'language',
  startup: 'startup',
  version: 'version',
  api: 'api',
  build: 'build',
  license: 'license',
} as const;

/** 语言的选项：跟随系统，或者定成一种。 */
const LANGUAGE_CHOICES = ['system', ...LOCALES] as const;

/** 语言选了什么，见 `LANGUAGE_CHOICES`。 */
export type LanguageChoice = 'system' | Locale;

/** 「通用」显示什么。 */
interface GeneralState {
  readonly language: LanguageChoice;
  readonly startup: StartupCanvas;
  /** 软件的完整版本号，带通道和构建信息。 */
  readonly version: string;
  /** 通道和构建的提交号，都从完整版本号里取；本机开发构建才有提交号。 */
  readonly channel: ReleaseChannel;
  readonly build: string | null;
  /** 这个软件的插件接口级别。 */
  readonly api: number;
  /** 本机 host 报的它还认的最老一级插件接口；host 没报时是 `null`。 */
  readonly minApi: number | null;
  readonly license: string;
  readonly revealed: RevealedRow;
  /** 配置文件里写错的地方。 */
  readonly problems: readonly ConfigProblem[];
  /** 最近一次没改成的原因；改成了是 `null`。 */
  readonly failure: SaveFailure | null;
}

const LICENSE = 'Apache-2.0';
const DEFAULT_STARTUP: StartupCanvas = 'last-canvas';
const GENERAL_TAB_NAME = '通用';

function configuredIn(ctx: Context): Pick<GeneralState, 'language' | 'startup' | 'problems'> {
  const { language, startup } = ctx.config.get(generalConfig);
  return { language: language ?? 'system', startup, problems: ctx.config.problems(generalConfig) };
}

// 有的上下文里没有到 host 的连接（只测页面的），那就当 host 没报
function minApiOf(ctx: Context): number | null {
  return ctx.get('hosts')?.local()?.pluginApi?.min ?? null;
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

/** 「通用」的模型；`app` 是软件的完整版本号和插件接口级别（`ctx.app` 里的）。 */
export function createGeneralModel(app: { readonly version: string; readonly api: number }) {
  return defineModel({
    type: 'openatelier.settings/general',
    params: z.object({}),
    commands: GENERAL_COMMANDS,
    create(ctx: Context, _params: Record<string, never>) {
      const { channel, build } = parseVersion(app.version);
      const state: GeneralState = {
        ...configuredIn(ctx),
        version: app.version,
        channel,
        build,
        api: app.api,
        minApi: minApiOf(ctx),
        license: LICENSE,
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
            const failure = await save([changeOf('language', language, 'system')]);
            setState({ ...getState(), failure });
          },
          setStartup: async ({ startup }, { getState, setState }) => {
            const failure = await save([changeOf('startup', startup, DEFAULT_STARTUP)]);
            setState({ ...getState(), failure });
          },
        },
        start: (self) => {
          const update = (): void => self.setState({ ...self.getState(), ...configuredIn(ctx) });
          self.signal.onCancel(ctx.config.watch(generalConfig, update));
          const updateMinApi = (): void =>
            self.setState({ ...self.getState(), minApi: minApiOf(ctx) });
          const stopHosts = ctx.get('hosts')?.subscribe(updateMinApi);
          if (stopHosts !== undefined) {
            self.signal.onCancel(stopHosts);
          }
        },
      };
    },
  });
}
