import { defineModel, z, type Context } from '@openatelier/sdk';

/** 计数器的状态。 */
interface CounterState {
  readonly count: number;
}

const nothing = {
  input: z.object({}),
  output: z.void(),
  visibility: 'internal',
  risk: 'safe',
} as const;

/** 计数器模型：加一、减一、清零。 */
export const counterModel = defineModel({
  type: 'openatelier.demo/counter',
  params: z.object({}),
  commands: {
    increment: { ...nothing, describe: '加一' },
    decrement: { ...nothing, describe: '减一' },
    reset: { ...nothing, describe: '清零' },
  },
  create(_ctx: Context, _params: Record<string, never>) {
    const state: CounterState = { count: 0 };
    return {
      state,
      commands: {
        increment: (_input, { getState, setState }) => setState({ count: getState().count + 1 }),
        decrement: (_input, { getState, setState }) => setState({ count: getState().count - 1 }),
        reset: (_input, { setState }) => setState({ count: 0 }),
      },
    };
  },
});
