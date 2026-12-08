import { defineOverlay, pickResultSchema, type Context, type FilePicker } from '@openatelier/sdk';
import { webView } from '@openatelier/ui';
import { messages } from '../../i18n/messages.ts';
import { states } from '../shared/index.ts';
import { createPickerModel } from './models/picker.ts';
import { pickerShortcuts } from './picker-shortcuts.ts';
import { PickerView } from './views/picker-view.tsx';

/**
 * 弹层和文件选择是它登记的位置；模型读目录用 `fs`，记住停在哪、看法用 `state`（需求 0116），拷贝路径用 `clipboard`。
 */
export const inject = ['overlays', 'filePicker', 'fs', 'state', 'clipboard'];

// 插件装上就订着记忆，值到了什么都不用做：订着本身就是目的
function keepSubscribed(): void {}

/**
 * 登记文件选择器弹层，把弹出它的实现登记到 `ctx.filePicker`（需求 0035）。别的插件只依赖 sdk，调 `ctx.filePicker.pick`
 * 弹出它；插件卸掉时两个登记都撤掉，开着的选择器关掉、兑现成 `null`，之后 `pick` 失败。
 */
export function apply(ctx: Context): void {
  const overlay = defineOverlay({
    name: messages.ref('pickerName'),
    // 选择器自己的剪贴板跟着插件：关了选择器再开还能贴
    model: createPickerModel({ current: null }),
    result: pickResultSchema,
    views: { web: webView(PickerView) },
    title: (state) => state.options.title,
    shortcuts: pickerShortcuts,
  });
  ctx.overlays.register(overlay);
  const filePicker: FilePicker = { pick: (options) => ctx.overlays.open(overlay, options) };
  ctx.filePicker.register(filePicker);
  // 打开选择器时就要定从哪个目录开始（需求 0116）：等到那时才订，本地没留过的页面头一回打开用不上 host 上记着的。
  // 装上就订，本机 host 一连上值就到；订阅跟着插件，卸掉时自动撤
  for (const memory of states) {
    ctx.state.watch(memory, keepSubscribed);
  }
}
