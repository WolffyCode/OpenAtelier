import { defineChatRenderer, defineComposerControl, type Context } from '@openatelier/sdk';
import { chatItemView, composerControlView, pendingRequestView } from '@openatelier/ui';
import { DemoEditView, DemoQuestionView, DemoTemplateButton } from './views/demo-views.tsx';

/** 插件 id：不是 `openatelier.` 开头，登记表把它当第三方。 */
export const name = 'alice.demo-renderers';

/** 要等渲染器登记表就绪。 */
export const inject = ['chatRenderers'];

/** 替换 `tool.edit` 的显示。 */
export const editRenderer = defineChatRenderer({
  id: 'alice.demo-renderers/edit',
  match: { kind: 'tool.edit', versions: [1] },
  view: { web: chatItemView(DemoEditView) },
});

/** 新增 `request.question` 的渲染器。 */
export const questionRenderer = defineChatRenderer({
  id: 'alice.demo-renderers/question',
  match: { kind: 'request.question', versions: [1] },
  view: { web: pendingRequestView(DemoQuestionView) },
});

/** 工具栏上一个插入模板的按钮。 */
export const templateButton = defineComposerControl({
  id: 'alice.demo-renderers/template',
  slot: 'toolbar',
  order: 50,
  view: { web: composerControlView(DemoTemplateButton) },
});

/** 登记两个渲染器和一个输入区控件；插件卸掉时登记自动撤掉。 */
export function apply(ctx: Context): void {
  ctx.chatRenderers.register(editRenderer);
  ctx.chatRenderers.register(questionRenderer);
  ctx.chatRenderers.addComposerControl(templateButton);
}
