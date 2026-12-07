import { defineModel, z, type Context } from '@openatelier/sdk';

export const cardModel = defineModel({
  type: '__PLUGIN_ID__/__PLUGIN_NAME__',
  params: z.object({}),
  commands: {
    increment: {
      input: z.object({}), output: z.void(), visibility: 'public', risk: 'safe', describe: '计数加一',
    },
  },
  create(_ctx: Context, _params: Record<string, never>) {
    return {
      state: { count: 0 },
      commands: {
        increment: (_input, runtime) => {
          const count = runtime.getState().count + 1;
          runtime.setState({ count });
        },
      },
    };
  },
});
