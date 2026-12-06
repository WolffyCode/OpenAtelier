import type { ComponentDefinition } from '@openatelier/sdk';
import type { ModelInstance } from '../models/model-instance.ts';

/** 一个页签的内容现在是什么样：建模型中、能显示了、建失败了、组件没登记、存下来的内容比组件新。 */
export type TabContent =
  | { readonly status: 'loading'; readonly componentId: string }
  | {
      readonly status: 'ready';
      readonly componentId: string;
      readonly component: ComponentDefinition;
      readonly model: ModelInstance;
    }
  | { readonly status: 'failed'; readonly componentId: string; readonly error: unknown }
  | { readonly status: 'missing-component'; readonly componentId: string }
  /** 存下来的内容版本比组件声明的新：打不开，内容原样留着，不写不删。 */
  | { readonly status: 'newer-content'; readonly componentId: string };

/** 等内容的模型建好；建不起来、打不开、页签没了时得到 `undefined`。`subscribe` 在内容变了时调监听者。 */
export function whenModelReady(
  readContent: () => TabContent | undefined,
  subscribe: (listener: () => void) => () => void,
): Promise<ModelInstance | undefined> {
  return new Promise((resolve) => {
    const settle = (): boolean => {
      const content = readContent();
      if (content?.status === 'loading') {
        return false;
      }
      resolve(content?.status === 'ready' ? content.model : undefined);
      return true;
    };
    if (settle()) {
      return;
    }
    const unsubscribe = subscribe(() => {
      if (settle()) {
        unsubscribe();
      }
    });
  });
}
