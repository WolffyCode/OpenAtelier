import { defineModel, z, type Context } from '@openatelier/sdk';
import { NOTHING_REVEALED, revealCommand, revealRow, type RevealedRow } from './revealed-row.ts';

/** 「通用」里的各行；搜索跳过来时提示里写的就是它们。 */
export const GENERAL_ROWS = { version: 'version', license: 'license' } as const;

/** 「通用」显示什么。 */
export interface GeneralState {
  /** 还没发过版时是 `null`。 */
  readonly version: string | null;
  readonly license: string;
  readonly revealed: RevealedRow;
}

const UNRELEASED_VERSION = '0.0.0';
const LICENSE = 'Apache-2.0';

/** 「通用」的模型；`appVersion` 是程序的版本号，由入口给。 */
export function createGeneralModel(appVersion: string) {
  return defineModel({
    type: 'openatelier.settings/general',
    params: z.object({}),
    commands: { reveal: revealCommand },
    create(_ctx: Context, _params: Record<string, never>) {
      const state: GeneralState = {
        version: appVersion === UNRELEASED_VERSION ? null : appVersion,
        license: LICENSE,
        revealed: NOTHING_REVEALED,
      };
      return {
        state,
        commands: {
          reveal: ({ hints }, { getState, setState }) => {
            const revealed = revealRow(getState().revealed, hints);
            setState({ ...getState(), revealed });
          },
        },
      };
    },
  });
}
