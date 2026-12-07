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

/** 计数器模型：加一、减一、清零。数字存下来，刷新、重启后照旧。 */
export const counterModel = defineModel({
  type: 'alice.demo-cards/counter',
  params: z.object({}),
  persisted: z.object({ count: z.number().int() }),
  persistedVersion: 1,
  commands: {
    increment: { ...nothing, describe: '加一' },
    decrement: { ...nothing, describe: '减一' },
    reset: { ...nothing, describe: '清零' },
  },
  create(_ctx: Context, _params: Record<string, never>, persisted: CounterState | undefined) {
    const state: CounterState = persisted ?? { count: 0 };
    return {
      state,
      snapshot: ({ count }) => ({ count }),
      commands: {
        increment: (_input, { getState, setState }) => setState({ count: getState().count + 1 }),
        decrement: (_input, { getState, setState }) => setState({ count: getState().count - 1 }),
        reset: (_input, { setState }) => setState({ count: 0 }),
      },
    };
  },
});
