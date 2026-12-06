import type {
  ChatRenderScope,
  ChatSessionInfo,
  JsonValue,
  PermissionRequest,
} from '@openatelier/sdk';
import { joinClassNames, PendingRequestSlot, subtleScrollbar } from '@openatelier/ui';
import type { ReactNode } from 'react';
import styles from './chat.module.css';

const TEST_ID = 'chat-dock';

/** 回答一个待处理请求：允许（带按钮 id）、拒绝、回答提问。 */
export interface RequestHandlers {
  readonly approve: (requestId: string, actionId?: string) => void;
  readonly deny: (requestId: string, reason?: string) => void;
  readonly answer: (requestId: string, input: Readonly<Record<string, JsonValue>>) => void;
}

/**
 * 要你处理的：停在输入框正上方，橙色边框，内容长了自己滚。每个请求交给登记表挑出来的渲染器画，
 * 回答都只在用户点了时发。
 */
export function ChatDock(props: {
  readonly requests: readonly PermissionRequest[];
  readonly scope: ChatRenderScope;
  readonly session: ChatSessionInfo;
  readonly handlers: RequestHandlers;
}): ReactNode {
  const { requests, handlers } = props;
  if (requests.length === 0) {
    return null;
  }
  return (
    <div className={joinClassNames(styles.dock, subtleScrollbar)} data-testid={TEST_ID}>
      {requests.map((request) => (
        <PendingRequestSlot
          key={request.id}
          scope={props.scope}
          request={request}
          session={props.session}
          actions={{
            approve: (actionId) => handlers.approve(request.id, actionId),
            deny: (reason) => handlers.deny(request.id, reason),
            answer: (input) => handlers.answer(request.id, input),
          }}
        />
      ))}
    </div>
  );
}
