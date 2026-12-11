import {
  CHAT_DATA_VERSION,
  defineChatRenderer,
  type AppearanceService,
  type ChatRendererDefinition,
} from '@openatelier/sdk';
import {
  chatItemView,
  pendingRequestView,
  type ChatItemViewProps,
  type PendingRequestViewProps,
} from '@openatelier/ui';
import type { ReactNode } from 'react';
import { AppearanceProvider } from './views/appearance-context.tsx';
import { AssistantMessageView, ReasoningView, UserMessageView } from './views/message-views.tsx';
import { PlanRequestView } from './views/plan-request-view.tsx';
import { QuestionItemView } from './views/question-item-view.tsx';
import { QuestionRequestView } from './views/question-request-view.tsx';
import { PermissionRequestView } from './views/request-views.tsx';
import {
  CompactionView,
  ErrorView,
  NotificationView,
  PlanItemView,
  ProviderSwitchView,
  TodoView,
} from './views/status-views.tsx';
import { ToolCallView } from './views/tool-call-view.tsx';

const PLUGIN_ID = 'openatelier.chat-renderers';
const VERSIONS = [CHAT_DATA_VERSION];

type ItemView = (props: ChatItemViewProps) => ReactNode;
type RequestView = (props: PendingRequestViewProps) => ReactNode;

function itemRenderer(
  name: string,
  kind: string,
  view: { readonly component: ItemView; readonly appearance: AppearanceService },
): ChatRendererDefinition {
  const { component: View, appearance } = view;
  return defineChatRenderer({
    id: `${PLUGIN_ID}/${name}`,
    match: { kind, versions: VERSIONS },
    view: {
      web: chatItemView((props) => (
        <AppearanceProvider service={appearance}>
          <View {...props} />
        </AppearanceProvider>
      )),
    },
  });
}

function requestRenderer(
  name: string,
  kind: string,
  view: { readonly component: RequestView; readonly appearance: AppearanceService },
): ChatRendererDefinition {
  const { component: View, appearance } = view;
  return defineChatRenderer({
    id: `${PLUGIN_ID}/${name}`,
    match: { kind, versions: VERSIONS },
    view: {
      web: pendingRequestView((props) => (
        <AppearanceProvider service={appearance}>
          <View {...props} />
        </AppearanceProvider>
      )),
    },
  });
}

const ITEM_RENDERERS: readonly (readonly [name: string, kind: string, view: ItemView])[] = [
  ['user-message', 'message.user', UserMessageView],
  ['assistant-message', 'message.assistant', AssistantMessageView],
  ['reasoning', 'reasoning', ReasoningView],
  ['tool-call', 'tool.*', ToolCallView],
  ['plan', 'tool.plan', PlanItemView],
  ['question', 'tool.question', QuestionItemView],
  ['todo', 'todo', TodoView],
  ['error', 'error', ErrorView],
  ['notification', 'notification', NotificationView],
  ['compaction', 'compaction', CompactionView],
  ['provider-switch', 'providerSwitch', ProviderSwitchView],
];

const REQUEST_RENDERERS: readonly (readonly [name: string, kind: string, view: RequestView])[] = [
  ['permission-request', 'request.*', PermissionRequestView],
  ['plan-request', 'request.plan', PlanRequestView],
  ['question-request', 'request.question', QuestionRequestView],
];

/**
 * 自带的渲染器：每一类条目、每一种待处理请求都有。跟第三方插件走同一套登记接口；同样具体时第三方的优先，
 * 主人在配置里指定的最优先。工具调用用一个 `tool.*` 接住，计划、提问各有一个更具体的。
 * 视图都能拿到外观（{@link AppearanceProvider}）。
 */
export function builtinRenderersOf(appearance: AppearanceService): ChatRendererDefinition[] {
  return [
    ...ITEM_RENDERERS.map(([name, kind, component]) =>
      itemRenderer(name, kind, { component, appearance }),
    ),
    ...REQUEST_RENDERERS.map(([name, kind, component]) =>
      requestRenderer(name, kind, { component, appearance }),
    ),
  ];
}
