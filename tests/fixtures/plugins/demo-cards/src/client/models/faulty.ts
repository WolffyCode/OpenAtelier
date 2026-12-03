import { defineModel, z, type Context } from '@openatelier/sdk';

/** 出错卡能弄坏的部分。 */
export const FAULTY_PARTS = ['view', 'title', 'icon', 'dirty', 'activate'] as const;

/** 出错卡的一个部分。 */
export type FaultyPart = (typeof FAULTY_PARTS)[number];

/** 出错卡的状态：哪些部分已经弄坏了。 */
interface FaultyState {
  readonly brokenParts: readonly FaultyPart[];
}

/** 出错卡：用来验证组件的回调出错时只影响这一个页签。 */
export const faultyModel = defineModel({
  type: 'openatelier.demo/faulty',
  params: z.object({}),
  commands: {
    breakPart: {
      input: z.object({ part: z.enum(FAULTY_PARTS) }),
      output: z.void(),
      describe: '让这张卡的某一部分从现在起出错',
      visibility: 'internal',
      risk: 'safe',
    },
  },
  create(_ctx: Context, _params: Record<string, never>) {
    const state: FaultyState = { brokenParts: [] };
    let current = state;
    const failIfBroken = (): void => {
      if (current.brokenParts.includes('activate')) {
        throw new Error('出错卡：暂停和恢复故意出错');
      }
    };
    return {
      state,
      commands: {
        breakPart: ({ part }, { getState, setState }) => {
          current = { brokenParts: [...getState().brokenParts, part] };
          setState(current);
        },
      },
      activate: failIfBroken,
      deactivate: failIfBroken,
    };
  },
});

/** 建不起来的卡：模型的 create 总是抛错。 */
export const brokenModel = defineModel({
  type: 'openatelier.demo/broken',
  params: z.object({}),
  commands: {},
  create(_ctx: Context, _params: Record<string, never>): never {
    throw new Error('建不起来的卡：create 故意出错');
  },
});
