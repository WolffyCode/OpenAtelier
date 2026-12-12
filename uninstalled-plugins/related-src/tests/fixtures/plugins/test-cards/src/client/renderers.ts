import { z, defineChatRenderer, defineComposerControl, type Context } from '@openatelier/sdk';
import { chatItemView, composerControlView, pendingRequestView } from '@openatelier/ui';
import { EditProbe, QuestionProbe, ComposerProbe } from './views/renderers.tsx';

const TOOLBAR_ORDER = 50;

const edit = defineChatRenderer({
  id: 'alice.test-cards/edit',
  schema: z.object({ detail: z.object({ filePath: z.string().startsWith('/fixture/') }) }),
  match: { kind: 'tool.edit', versions: [1] },
  view: { web: chatItemView(EditProbe) },
});
const question = defineChatRenderer({
  id: 'alice.test-cards/question',
  schema: z.object({ name: z.literal('FixtureQuestion') }),
  match: { kind: 'request.question', versions: [1] },
  view: { web: pendingRequestView(QuestionProbe) },
});
const template = defineComposerControl({
  id: 'alice.test-cards/template',
  slot: 'toolbar',
  order: TOOLBAR_ORDER,
  when: (session) => session.cwd === '/fixture',
  view: { web: composerControlView(ComposerProbe) },
});

/** 与卡片共用真实插件身份，验证第三方渲染优先级及卸载。 */
export function registerRenderers(ctx: Context): void {
  ctx.chatRenderers.register(edit);
  ctx.chatRenderers.register(question);
  ctx.chatRenderers.addComposerControl(template);
}
