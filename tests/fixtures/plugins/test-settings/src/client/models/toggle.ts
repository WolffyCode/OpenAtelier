import { defineModel, z, type Context } from '@openatelier/sdk';

const toggleCommand = {
  input: z.object({ isOn: z.boolean() }),
  output: z.void(),
  describe: '打开或关上',
  visibility: 'internal',
  risk: 'safe',
} as const;

/** 只有一个开关的模型；夹具里几张卡都用它，各有各的类型 id。 */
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
