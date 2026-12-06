import {
  CHAT_DATA_VERSION,
  defineChatRenderer,
  type ChatRendererDefinition,
} from '@openatelier/sdk';
import {
  chatItemView,
  pendingRequestView,
  type ChatItemViewProps,
  type PendingRequestViewProps,
} from '@openatelier/ui';
import type { ReactNode } from 'react';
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

function itemRenderer(
  name: string,
  kind: string,
  view: (props: ChatItemViewProps) => ReactNode,
): ChatRendererDefinition {
  return defineChatRenderer({
    id: `${PLUGIN_ID}/${name}`,
    match: { kind, versions: VERSIONS },
    view: { web: chatItemView(view) },
  });
}

function requestRenderer(
  name: string,
  kind: string,
  view: (props: PendingRequestViewProps) => ReactNode,
): ChatRendererDefinition {
  return defineChatRenderer({
    id: `${PLUGIN_ID}/${name}`,
    match: { kind, versions: VERSIONS },
    view: { web: pendingRequestView(view) },
  });
}

/**
 * 自带的渲染器：每一类条目、每一种待处理请求都有。跟第三方插件走同一套登记接口；同样具体时第三方的优先，
 * 主人在配置里指定的最优先。工具调用用一个 `tool.*` 接住，计划、提问各有一个更具体的。
 */
export const builtinRenderers: readonly ChatRendererDefinition[] = [
  itemRenderer('user-message', 'message.user', UserMessageView),
  itemRenderer('assistant-message', 'message.assistant', AssistantMessageView),
  itemRenderer('reasoning', 'reasoning', ReasoningView),
  itemRenderer('tool-call', 'tool.*', ToolCallView),
  itemRenderer('plan', 'tool.plan', PlanItemView),
  itemRenderer('question', 'tool.question', QuestionItemView),
  itemRenderer('todo', 'todo', TodoView),
  itemRenderer('error', 'error', ErrorView),
  itemRenderer('notification', 'notification', NotificationView),
  itemRenderer('compaction', 'compaction', CompactionView),
  itemRenderer('provider-switch', 'providerSwitch', ProviderSwitchView),
  requestRenderer('permission-request', 'request.*', PermissionRequestView),
  requestRenderer('plan-request', 'request.plan', PlanRequestView),
  requestRenderer('question-request', 'request.question', QuestionRequestView),
];
