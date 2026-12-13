import { defineModel, revealCommandOf, z, type Context } from '@openatelier/sdk';

const labelParams = z.object({});
const searchHintsSchema = z.object({ search: z.string() });

/** 组件组的页、子页、节的模型：只记设置点搜索结果时交来的那一项（`hints.search`），好让测试看到交对了。 */
export function labelModelOf(type: string) {
  return defineModel({
    type,
    params: labelParams,
    commands: { reveal: revealCommandOf(labelParams, '记下设置搜到的是哪一项') },
    create(_ctx: Context, _params: Record<string, never>) {
      const state: { revealed: string | null } = { revealed: null };
      return {
        state,
        commands: {
          reveal: ({ hints }, { setState }) => {
            const parsed = searchHintsSchema.safeParse(hints);
            setState({ revealed: parsed.success ? parsed.data.search : null });
          },
        },
      };
    },
  });
}

/** 主机组那一页的模型：画出设置交来的 `hostId`，验它是本机 host 的真 id。 */
export const hostModel = defineModel({
  type: 'alice.test-settings-page/host',
  params: z.object({ hostId: z.string() }),
  commands: {},
  create(_ctx: Context, params: { readonly hostId: string }) {
    const state: { hostId: string } = { hostId: params.hostId };
    return { state, commands: {} };
  },
});
