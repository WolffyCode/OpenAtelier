import type { TabContent } from '@openatelier/client-core';
import { formatMessage, isPluginState, type PluginState, type TabId } from '@openatelier/sdk';
import {
  Button,
  themeTokens,
  RenderErrorBoundary,
  ShortcutScopeProvider,
  useDisplayText,
  useText,
  webViewComponentOf,
  type ContentSize,
} from '@openatelier/ui';
import { createElement, useCallback, useState, type ReactNode } from 'react';
import { messages } from '../messages.ts';
import { useDeclaringPlugin, useIsTabActive, useTabContent } from '../runtime-hooks.ts';
import { useWorkbench } from '../workbench-context.ts';
import styles from './card.module.css';

const ALERT_ROLE = 'alert';
const CONTENT_LAYER = 'content';

/** 内容放在哪儿、现在什么情况，交给视图。 */
interface ContentSituation {
  readonly size: ContentSize;
  /** 这张卡是不是当前焦点。 */
  readonly isFocused: boolean;
  readonly isReadOnly: boolean;
}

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

// 插件的状态在占位上怎么说：按状态取文案的键
const PLUGIN_STATE_TEXT = {
  running: 'pluginRunning',
  disabled: 'pluginDisabled',
  incompatible: 'pluginIncompatible',
  failed: 'pluginFailed',
  waiting: 'pluginWaiting',
  'safe-mode': 'pluginSafeMode',
} as const satisfies Record<PluginState, keyof ReturnType<typeof messages.pick>>;

/** 组件没登记：按清单查出是哪个插件的、它现在怎么了（需求 0106）；查不到就只说打不开。 */
function MissingComponentNotice(props: { readonly componentId: string }): ReactNode {
  const text = useText(messages);
  const display = useDisplayText();
  const plugin = useDeclaringPlugin(props.componentId);
  if (plugin === undefined) {
    return <Notice title={text.contentMissing} detail={props.componentId} />;
  }
  // host 可能报更新的状态，不认识的原样写出来
  const stateText = isPluginState(plugin.state)
    ? text[PLUGIN_STATE_TEXT[plugin.state]]
    : formatMessage(text.pluginUnknown, { state: plugin.state });
  const title = formatMessage(text.needsPlugin, { name: display(plugin.name), state: stateText });
  return <Notice title={title} detail={props.componentId} />;
}

function ReadyView(
  props: ContentSituation & { readonly content: Extract<TabContent, { status: 'ready' }> },
): ReactNode {
  const { content, size, isFocused, isReadOnly } = props;
  const { runtime, platform } = useWorkbench();
  const text = useText(messages);
  const [attempt, setAttempt] = useState(0);
  const reportError = useCallback(
    (message: string, error: unknown) => runtime.reportError(message, error),
    [runtime],
  );
  const View = webViewComponentOf(content.component.views.web);
  if (View === undefined) {
    return <Notice title={text.contentMissing} detail={content.componentId} />;
  }
  return (
    // 视图渲染出错只影响这一个页签，标题栏、拖动、关闭照常
    <RenderErrorBoundary
      key={attempt}
      onError={(error) => runtime.reportError(`页签 ${content.model.id} 的视图渲染出错了`, error)}
      renderFallback={() => (
        <Notice title={text.contentError}>
          <Button onClick={() => setAttempt((count) => count + 1)}>{text.retry}</Button>
        </Notice>
      )}
    >
      {/* 这个页签的组件声明的快捷键：焦点在这张卡里时它们是页签内容那一层（需求 0045） */}
      <ShortcutScopeProvider
        scopeKey={content.model.id}
        owner={content.componentId}
        layer={CONTENT_LAYER}
        shortcuts={content.component.shortcuts}
        model={content.model}
        onError={reportError}
      >
        {createElement(View, {
          model: content.model,
          size,
          isFocused,
          isActive: true,
          isReadOnly,
          theme: themeTokens,
          platform,
        })}
      </ShortcutScopeProvider>
    </RenderErrorBoundary>
  );
}

/**
 * 一个页签、一张设置卡的内容：画它的视图；建模型中、建失败、组件没登记、存下来的内容比组件新、模型暂停时显示对应的占位。
 * 只读时视图拿到 `isReadOnly`，把输入框禁掉。
 */
export function TabContentView(props: ContentSituation & { readonly tabId: TabId }): ReactNode {
  const { tabId, ...situation } = props;
  const { runtime } = useWorkbench();
  const text = useText(messages);
  const content = useTabContent(tabId);
  const isActive = useIsTabActive(tabId);
  if (content === undefined || content.status === 'loading') {
    return null;
  }
  if (content.status === 'failed') {
    return (
      <Notice title={text.contentError}>
        <Button onClick={() => runtime.retryTab(tabId)}>{text.retry}</Button>
      </Notice>
    );
  }
  // 组件没登记、存下来的内容比组件新：都打不开，内容原样留在存储里
  if (content.status === 'missing-component') {
    return <MissingComponentNotice componentId={content.componentId} />;
  }
  if (content.status === 'newer-content') {
    return <Notice title={text.contentMissing} detail={content.componentId} />;
  }
  // 暂停的页签不挂视图：视口外的卡、切走的画布不占渲染
  if (!isActive) {
    return null;
  }
  return <ReadyView content={content} {...situation} />;
}
