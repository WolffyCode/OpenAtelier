import type { ComponentDefinition } from './component.ts';
import type { JsonValue } from '@openatelier/protocol';
import type { ModelHandle } from './model.ts';
import { REVEAL_COMMAND } from './open.ts';
import type { TabId } from './ids.ts';
import { isSameJson } from './same-json.ts';

// 「已经开着同一个东西」和「打开到它时交代一声」：画布上的页签、设置里的卡用同一套（需求 0003、0048）

type LogError = (message: string, error: unknown) => void;

/** 正显示着某个东西的页签或者设置卡。 */
export interface ShownThing {
  readonly id: TabId;
  readonly component: ComponentDefinition;
  /** 打开时的参数；模型还没建好时用它比。 */
  readonly params: unknown;
  /** 建好了的模型；还没建好、建不起来时是 `undefined`。 */
  readonly model: Pick<ModelHandle, 'getState'> | undefined;
}

function identityOf(shown: ShownThing, logError: LogError): unknown {
  const { model, params } = shown;
  const { identity } = shown.component.model;
  if (model === undefined || identity === undefined) {
    return params;
  }
  try {
    return identity(model.getState());
  } catch (error) {
    // 算不出来就当作「不是同一个东西」，大不了多开一个
    logError(`页签 ${shown.id} 的 identity 出错了`, error);
    return undefined;
  }
}

/** 显示的是不是 `target`：两边都按组件的 params schema 规范化再比。 */
export function isShowing(shown: ShownThing, target: JsonValue, logError: LogError): boolean {
  const { params } = shown.component.model;
  const current = params.safeParse(identityOf(shown, logError));
  const wanted = params.safeParse(target);
  return current.success && wanted.success && isSameJson(current.data, wanted.data);
}

/** 打开到它时调模型的 `reveal`。交代提示（比如跳到第几行）不影响打开的结果，它自己的错误记日志。 */
export async function revealIn(
  model: Pick<ModelHandle, 'id' | 'dispatch'>,
  input: { readonly target: JsonValue; readonly hints: JsonValue },
  logError: LogError,
): Promise<void> {
  try {
    await model.dispatch(REVEAL_COMMAND, input);
  } catch (error) {
    logError(`页签 ${model.id} 的 ${REVEAL_COMMAND} 出错了`, error);
  }
}
