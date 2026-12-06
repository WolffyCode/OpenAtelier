import { defineComposerControl, type ComposerControlDefinition } from '@openatelier/sdk';
import { composerControlView } from '@openatelier/ui';
import { ModePicker } from './mode-picker.tsx';
import { ModelPicker } from './model-picker.tsx';

const PLUGIN_ID = 'openatelier.agents';
// 选择器在工具栏里排在最前面，第三方控件默认的 0 排在它们后面
const ORDER = { model: -20, mode: -10 } as const;

/**
 * 自带的选择器：跟第三方控件走同一个插槽接口（`toolbar`），排在最前面。第三方可以登记同一个插槽里的控件，
 * 也可以由主人在配置里换掉它们（以后）。
 */
export const choiceControls: readonly ComposerControlDefinition[] = [
  defineComposerControl({
    id: `${PLUGIN_ID}/model-picker`,
    slot: 'toolbar',
    order: ORDER.model,
    view: { web: composerControlView(ModelPicker) },
  }),
  defineComposerControl({
    id: `${PLUGIN_ID}/mode-picker`,
    slot: 'toolbar',
    order: ORDER.mode,
    view: { web: composerControlView(ModePicker) },
  }),
];
