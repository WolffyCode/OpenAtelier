import { defineModel, generalConfig, z, type Context } from '@openatelier/sdk';
import { config, TOGGLE_KEY } from '../../shared/index.ts';

// 核心分类所有插件能读、只有系统插件能写：第三方写它必须被拒，host 上的文件不变
const CORE_KEY = 'startup';
const CORE_VALUE = 'first-canvas';

/** 配置组件使用登记它的插件身份，保存失败留在模型状态里。 */
export const configModel = defineModel({
  type: 'alice.config-toggle/config',
  params: z.object({}),
  commands: {
    set: {
      input: z.object({ isOn: z.boolean() }),
      output: z.void(),
      describe: '打开或关上',
      visibility: 'internal',
      risk: 'privileged',
    },
    writeCoreConfig: {
      input: z.object({}),
      output: z.void(),
      describe: '验证第三方写核心配置被拒绝',
      visibility: 'internal',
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
        writeCoreConfig: () =>
          ctx.config.update(generalConfig, [{ op: 'set', path: [CORE_KEY], value: CORE_VALUE }]),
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
