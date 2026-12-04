import type { CardState, TabContent } from '@openatelier/client-core';
import type { TabId } from '@openatelier/sdk';
import { Button, darkTheme, useText, webViewComponentOf, type ContentSize } from '@openatelier/ui';
import { Component, createElement, useState, type ErrorInfo, type ReactNode } from 'react';
import { messages } from '../messages.ts';
import { useIsTabActive, usePersistenceStatus, useTabContent } from '../runtime-hooks.ts';
import { useUi } from '../ui-store.ts';
import { useWorkbench } from '../workbench-context.ts';
import { BlankTabBody } from './blank-tab.tsx';
import styles from './card.module.css';

const ALERT_ROLE = 'alert';

function Notice(props: {
  readonly title: string;
  readonly detail?: string;
  readonly children?: ReactNode;
}): ReactNode {
  return (
    <div className={styles.notice} role={ALERT_ROLE}>
      <span>{props.title}</span>
      {props.detail === undefined ? null : (
        <span className={styles.noticeDetail}>{props.detail}</span>
      )}
      {props.children}
    </div>
  );
}

interface BoundaryProps {
  readonly onError: (error: unknown, info: ErrorInfo) => void;
  readonly renderFallback: () => ReactNode;
  readonly children: ReactNode;
}

// React 只有类组件能当错误边界；视图渲染出错只影响这一个页签，标题栏、拖动、关闭照常
class ViewErrorBoundary extends Component<BoundaryProps, { readonly hasError: boolean }> {
  override state = { hasError: false };

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    this.props.onError(error, info);
  }

  override render(): ReactNode {
    if (this.state.hasError) {
      return this.props.renderFallback();
    }
    return this.props.children;
  }
}

function ReadyView(props: {
  readonly content: Extract<TabContent, { status: 'ready' }>;
  readonly card: CardState;
  readonly size: ContentSize;
}): ReactNode {
  const { content, card, size } = props;
  const { runtime, platform } = useWorkbench();
  const text = useText(messages);
  const isFocused = useUi((state) => state.focusedCardId === card.id);
  const isReadOnly = usePersistenceStatus().mode === 'read-only';
  const [attempt, setAttempt] = useState(0);
  const View = webViewComponentOf(content.component.views.web);
  if (View === undefined) {
    return <Notice title={text.contentMissing} detail={content.componentId} />;
  }
  return (
    <ViewErrorBoundary
      key={attempt}
      onError={(error) => runtime.reportError(`页签 ${content.model.id} 的视图渲染出错了`, error)}
      renderFallback={() => (
        <Notice title={text.contentError}>
          <Button onClick={() => setAttempt((count) => count + 1)}>{text.retry}</Button>
        </Notice>
      )}
    >
      {createElement(View, {
        model: content.model,
        size,
        isFocused,
        isActive: true,
        isReadOnly,
        theme: darkTheme,
        platform,
      })}
    </ViewErrorBoundary>
  );
}

/**
 * 卡片的内容区：空白页签画宫格；内容页签画它的视图，建模型中、建失败、组件没登记、存下来的内容比组件新、
 * 模型暂停时显示对应的占位。只读时视图拿到 `isReadOnly`，把输入框禁掉。
 */
export function TabBody(props: {
  readonly card: CardState;
  readonly tabId: TabId;
  readonly size: ContentSize;
}): ReactNode {
  const { runtime } = useWorkbench();
  const text = useText(messages);
  const content = useTabContent(props.tabId);
  const isActive = useIsTabActive(props.tabId);
  const tab = props.card.tabs.find((each) => each.id === props.tabId);
  // 空白页签没有模型，内容区是外壳自己画的宫格
  if (tab?.kind === 'blank') {
    return <BlankTabBody tabId={props.tabId} />;
  }
  if (content === undefined || content.status === 'loading') {
    return null;
  }
  if (content.status === 'failed') {
    return (
      <Notice title={text.contentError}>
        <Button onClick={() => runtime.retryTab(props.tabId)}>{text.retry}</Button>
      </Notice>
    );
  }
  // 组件没登记、存下来的内容比组件新：都打不开，内容原样留在存储里
  if (content.status === 'missing-component' || content.status === 'newer-content') {
    return <Notice title={text.contentMissing} detail={content.componentId} />;
  }
  // 暂停的页签不挂视图：视口外的卡、切走的画布不占渲染
  if (!isActive) {
    return null;
  }
  return <ReadyView content={content} card={props.card} size={props.size} />;
}
