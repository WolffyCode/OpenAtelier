import type { ComponentDefinition } from '@openatelier/sdk';
import type { ModelInstance } from '../models/model-instance.ts';

/** 一个页签的内容现在是什么样：建模型中、能显示了、建失败了、组件没登记。 */
export type TabContent =
  | { readonly status: 'loading'; readonly componentId: string }
  | {
      readonly status: 'ready';
      readonly componentId: string;
      readonly component: ComponentDefinition;
      readonly model: ModelInstance;
    }
  | { readonly status: 'failed'; readonly componentId: string; readonly error: unknown }
  | { readonly status: 'missing-component'; readonly componentId: string };
