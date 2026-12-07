import { defineModel, z, type Context } from '@openatelier/sdk';
import { config, LIVE_MATCH_KEY } from '../../shared/index.ts';

const toggleCommand = {
  input: z.object({ isOn: z.boolean() }),
  output: z.void(),
  describe: '打开或关上',
  visibility: 'internal',
  risk: 'safe',
} as const;

/** 只有一个开关的模型；示例里几张卡都用它，各有各的类型 id。 */
export function createToggleModel(type: string) {
  return defineModel({
    type,
    params: z.object({}),
    commands: {
      set: toggleCommand,
    },
    create(_ctx: Context, _params: Record<string, never>) {
      return {
        state: { isOn: false },
        commands: { set: ({ isOn }, { setState }) => setState({ isOn }) },
      };
    },
  });
}

/** 一张卡的开关保存进插件自己的配置；其他布局示例仍只演示局部状态。 */
export const configuredToggleModel = defineModel({
  type: 'alice.demo-settings/single',
  params: z.object({}),
  commands: { set: { ...toggleCommand, risk: 'privileged' } },
  create(ctx: Context, _params: Record<string, never>) {
    const state: { isOn: boolean; failure: string | null } = {
      ...ctx.config.get(config),
      failure: null,
    };
    return {
      state,
      commands: {
        set: async ({ isOn }, { getState, setState }) => {
          try {
            await ctx.config.update(config, [{ op: 'set', path: [LIVE_MATCH_KEY], value: isOn }]);
            setState({ ...ctx.config.get(config), failure: null });
          } catch (error) {
            setState({
              ...getState(),
              failure: error instanceof Error ? error.message : String(error),
            });
          }
        },
      },
      start({ getState, setState }) {
        ctx.effect(() =>
          ctx.config.watch(config, () => setState({ ...getState(), ...ctx.config.get(config) })),
        );
      },
    };
  },
});
