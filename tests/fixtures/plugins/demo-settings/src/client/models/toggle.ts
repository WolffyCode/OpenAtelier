import { defineModel, z, type Context } from '@openatelier/sdk';
import { config } from '../../shared/index.ts';

const toggleCommand = {
  input: z.object({ isOn: z.boolean() }),
  output: z.void(),
  describe: '打开或关上',
  visibility: 'internal',
  risk: 'privileged',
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
  commands: { set: toggleCommand },
  create(ctx: Context, _params: Record<string, never>) {
    return {
      state: ctx.config.get(config),
      commands: {
        set: async ({ isOn }, { setState }) => {
          await ctx.config.update(config, [{ op: 'set', path: ['isOn'], value: isOn }]);
          setState(ctx.config.get(config));
        },
      },
      start({ setState }) {
        ctx.effect(() => ctx.config.watch(config, () => setState(ctx.config.get(config))));
      },
    };
  },
});
