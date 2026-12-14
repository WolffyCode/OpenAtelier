import { defineModel, z, type Context } from '@openatelier/sdk';

const MAX_TEXT = 200;

/**
 * 回声卡的状态。`text` 存下来；`startedAt` 和 `count` 只在内存里，用来判断卡重没重建（设计第 13.2 节）：
 * 重建了起来的时间会变、计数会归零，输入框里的字重建了也还在，证明不了什么。
 */
interface EchoCardState {
  readonly text: string;
  readonly startedAt: string;
  readonly count: number;
}

/** 回声卡的模型：写要发的字、把内存里的计数加一。 */
export const echoCardModel = defineModel({
  type: 'openatelier.test-echo-card/card',
  params: z.object({}),
  persisted: z.object({ text: z.string().max(MAX_TEXT) }),
  persistedVersion: 1,
  commands: {
    write: {
      input: z.object({ text: z.string().max(MAX_TEXT) }),
      output: z.void(),
      describe: '把要发的字换成 text',
      visibility: 'internal',
      risk: 'safe',
    },
    bump: {
      input: z.object({}),
      output: z.void(),
      describe: '把只在内存里的计数加一',
      visibility: 'internal',
      risk: 'safe',
    },
  },
  create(_ctx: Context, _params: Record<string, never>, persisted: { text: string } | undefined) {
    const state: EchoCardState = {
      text: persisted?.text ?? '',
      startedAt: new Date().toISOString(),
      count: 0,
    };
    return {
      state,
      snapshot: ({ text }) => ({ text }),
      commands: {
        write: ({ text }, { getState, setState }) => setState({ ...getState(), text }),
        bump: (_input, { getState, setState }) =>
          setState({ ...getState(), count: getState().count + 1 }),
      },
    };
  },
});
