import { defineOverlay, pickResultSchema, type Context, type FilePicker } from '@openatelier/sdk';
import { webView } from '@openatelier/ui';
import { messages } from '../../i18n/messages.ts';
import { createPickerMemory } from './models/picker-memory.ts';
import { createPickerModel } from './models/picker.ts';
import { pickerShortcuts } from './picker-shortcuts.ts';
import { PickerView } from './views/picker-view.tsx';

/** 插件 id。 */
export const name = 'openatelier.file-picker';

/** 要等插件弹层和文件选择就绪。选择器的模型读目录用的 `ctx.fs` 从它自己的上下文拿（客户端装上 `ctx.hosts` 时就有）。 */
export const inject = ['overlays', 'filePicker'];

/**
 * 登记文件选择器弹层，把弹出它的实现登记到 `ctx.filePicker`（需求 0035）。别的插件只依赖 sdk，调 `ctx.filePicker.pick`
 * 弹出它；插件卸掉时两个登记都撤掉，开着的选择器关掉、兑现成 `null`，之后 `pick` 失败。
 */
export function apply(ctx: Context): void {
  const overlay = defineOverlay({
    name: messages.ref('pickerName'),
    model: createPickerModel(createPickerMemory()),
    result: pickResultSchema,
    views: { web: webView(PickerView) },
    title: (state) => state.options.title,
    shortcuts: pickerShortcuts,
  });
  ctx.overlays.register(overlay);
  const filePicker: FilePicker = { pick: (options) => ctx.overlays.open(overlay, options) };
  ctx.filePicker.register(filePicker);
}
