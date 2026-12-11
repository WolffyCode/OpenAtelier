import type {
  ChatRenderScope,
  ChatSessionInfo,
  JsonValue,
  PermissionRequest,
} from '@openatelier/sdk';
import {
  joinClassNames,
  PendingRequestSlot,
  pressRequestKey,
  subtleScrollbar,
} from '@openatelier/ui';
import { useEffect, useRef, type ReactNode, type RefObject } from 'react';
import styles from './chat.module.css';

const TEST_ID = 'chat-dock';

/** 回答一个待处理请求：允许（带按钮 id）、拒绝、回答提问。 */
export interface RequestHandlers {
  readonly approve: (requestId: string, actionId?: string) => void;
  readonly deny: (requestId: string, reason?: string) => void;
  readonly answer: (requestId: string, input: Readonly<Record<string, JsonValue>>) => void;
}

// 卡刚出来的这一小会儿不接键：正打着字按下的 ↩ 不该变成同意
const ARRIVAL_GUARD_MS = 400;

/** 把一个键交给排在最前面的请求；接了返回真。刚出来的请求先不接。 */
export function useRequestKeys(
  dockRef: RefObject<HTMLDivElement | null>,
  firstRequestId: string | undefined,
): (key: string) => boolean {
  const arrivedAtRef = useRef(0);
  useEffect(() => {
    arrivedAtRef.current = firstRequestId === undefined ? 0 : performance.now();
  }, [firstRequestId]);
  return (key) => {
    const request = dockRef.current?.firstElementChild ?? null;
    const isSettled = performance.now() - arrivedAtRef.current >= ARRIVAL_GUARD_MS;
    return request !== null && isSettled && pressRequestKey(request, key);
  };
}

/**
 * 要你处理的：停在输入框正上方。每个请求交给登记表挑出来的渲染器画，内容长了在请求卡里滚；
 * 回答都只在用户点了、按了键时发。
 */
export function ChatDock(props: {
  readonly dockRef: RefObject<HTMLDivElement | null>;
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
    <div
      ref={props.dockRef}
      className={joinClassNames(styles.dock, subtleScrollbar)}
      data-testid={TEST_ID}
    >
      {requests.map((request) => (
        <div key={request.id}>
          <PendingRequestSlot
            scope={props.scope}
            request={request}
            session={props.session}
            actions={{
              approve: (actionId) => handlers.approve(request.id, actionId),
              deny: (reason) => handlers.deny(request.id, reason),
              answer: (input) => handlers.answer(request.id, input),
            }}
          />
        </div>
      ))}
    </div>
  );
}
