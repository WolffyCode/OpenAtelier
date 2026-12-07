import { defineModel, z, type Context } from '@openatelier/sdk';

/** 文本页、网页的状态：显示的是哪个东西，按规则打开到它过几次。 */
interface PageState {
  readonly title: string;
  readonly revealCount: number;
}

const pageParams = z.object({ title: z.string().default('') });

// 文本页和网页只差类型 id：都只显示收到的标题，用来接链接卡打开的东西
function definePageModel(type: string) {
  return defineModel({
    type,
    params: pageParams,
    commands: {
      reveal: {
        input: z.object({ target: z.unknown(), hints: z.unknown() }),
        output: z.void(),
        describe: '按跳转规则打开到这个页签时外壳调它；这里只记一次',
        visibility: 'internal',
        risk: 'safe',
      },
    },
    identity: (state: PageState) => ({ title: state.title }),
    create(_ctx: Context, params: z.output<typeof pageParams>) {
      const state: PageState = { title: params.title, revealCount: 0 };
      return {
        state,
        commands: {
          reveal: (_input, { getState, setState }) =>
            setState({ ...getState(), revealCount: getState().revealCount + 1 }),
        },
      };
    },
  });
}

/** 文本页模型：接「文本」场景。 */
export const textPageModel = definePageModel('alice.demo-cards/text-page');

/** 网页模型：接「网页」场景。 */
export const webPageModel = definePageModel('alice.demo-cards/web-page');
