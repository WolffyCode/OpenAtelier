import { defineModel, z, type Context } from '@openatelier/sdk';

/** 场景：打开一层。 */
export const LEVEL_KIND = 'openatelier.demo-settings/level';

/** 每一层列出的几项。 */
export const LEVEL_ITEMS = ['A', 'B', 'C'] as const;

/** 一层：从最外面走到这里依次点了什么。每一层都能接着往右开下一层。 */
export const levelModel = defineModel({
  type: LEVEL_KIND,
  // 页签直接摆出来的卡参数是 {}，就是最外面那层
  params: z.object({ path: z.array(z.string()).default([]) }),
  commands: {
    open: {
      input: z.object({ item: z.string() }),
      output: z.void(),
      describe: '在右边打开这一项',
      visibility: 'internal',
      risk: 'read',
    },
    reveal: {
      input: z.object({ target: z.unknown(), hints: z.unknown() }),
      output: z.void(),
      describe: '打开到它时调；这里没有要露出来的行',
      visibility: 'internal',
      risk: 'read',
    },
  },
  identity: (state: { path: string[] }) => state,
  create(ctx: Context, params: { path: string[] }) {
    return {
      state: params,
      commands: {
        open: async ({ item }, { getState }) => {
          await ctx.open.request({
            kind: LEVEL_KIND,
            target: { path: [...getState().path, item] },
          });
        },
        reveal: () => undefined,
      },
    };
  },
});
