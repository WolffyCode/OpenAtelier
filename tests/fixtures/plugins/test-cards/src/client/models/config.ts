import { defineModel, z, type Context } from '@openatelier/sdk';
import { config, TOGGLE_KEY } from '../../shared/index.ts';

const toggleCommand = {
  input: z.object({ isOn: z.boolean() }),
  output: z.void(),
  describe: '打开或关上',
  visibility: 'internal',
  risk: 'safe',
} as const;

/** 配置组件使用登记它的插件身份，保存失败留在模型状态里。 */
export const configModel = defineModel({
  type: 'alice.test-cards/config',
  params: z.object({}),
  commands: {
    set: { ...toggleCommand, risk: 'privileged' },
    writeForeign: {
      ...toggleCommand,
      input: z.object({}),
      describe: '验证越权写入被拒绝',
      risk: 'privileged',
    },
  },
  create(ctx: Context, _params: Record<string, never>) {
    const state: { isOn: boolean; failure: string | null } = {
      ...ctx.config.get(config),
      failure: null,
    };
    return {
      state,
      commands: {
        writeForeign: () =>
          ctx.config.update({ ...config, category: 'alice.foreign' }, [
            { op: 'set', path: ['isOn'], value: true },
          ]),
        set: async ({ isOn }, { getState, setState }) => {
          try {
            await ctx.config.update(config, [{ op: 'set', path: [TOGGLE_KEY], value: isOn }]);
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
