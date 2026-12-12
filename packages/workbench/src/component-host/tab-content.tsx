import { isWaitingContent, type TabContent, type WaitingContent } from '@openatelier/client-core';
import type { PluginDiagnosticInfo } from '@openatelier/protocol';
import { formatMessage, type TabId } from '@openatelier/sdk';
import {
  Button,
  notificationsContract,
  settingsEntryContract,
  themeTokens,
  RenderErrorBoundary,
  ShortcutScopeProvider,
  useDisplayText,
  useText,
  webViewComponentOf,
  type ContentSituation,
} from '@openatelier/ui';
import { createElement, useCallback, useState, useSyncExternalStore, type ReactNode } from 'react';
import { messages } from '../messages.ts';
import { useShellService } from '../shell-service.ts';
import { useWorkbench } from '../workbench-context.ts';
import styles from './tab-content.module.css';

const ALERT_ROLE = 'alert';
const CONTENT_LAYER = 'content';

// 这份内容此刻什么样、模型是不是活动的；组件宿主里变了就重画。活动不活动另取一份：暂停、恢复时内容还是同一个对象
function useContent(tabId: TabId): { content: TabContent | undefined; isActive: boolean } {
  const { componentHost } = useWorkbench().runtime;
  const subscribe = useCallback(
    (listener: () => void) => componentHost.subscribe(listener),
    [componentHost],
  );
  const content = useSyncExternalStore(subscribe, () => componentHost.content(tabId));
  const isActive = useSyncExternalStore(subscribe, () => {
    const current = componentHost.content(tabId);
    return current?.status === 'ready' && current.model.isActive;
  });
  return { content, isActive };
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

const START_TIMEOUT_CODE = 'start-timeout';

// 前端部分起不来时 host 那边记的诊断（需求 0250）：超时写几秒，import、apply 出错写原话，别的照码显示
function diagnosticDetail(diagnostic: PluginDiagnosticInfo, timeoutTemplate: string): string {
  const params = diagnostic.params ?? {};
  if (diagnostic.code === START_TIMEOUT_CODE) {
    return formatMessage(timeoutTemplate, { seconds: params['seconds'] ?? '' });
  }
  const message = params['message'];
  return message === undefined ? diagnostic.code : String(message);
}

// 只写一句「<插件> 怎么了」的几种占位用哪句文案
const PLUGIN_TITLES = {
  'plugin-starting': 'pluginStarting',
  'plugin-unreachable': 'pluginUnreachable',
  'plugin-disabled': 'pluginDisabled',
  'plugin-updating': 'pluginUpdating',
} as const satisfies Partial<Record<WaitingContent['status'], string>>;

// 没加载、怎么办写在「插件」页签详情里的几种（需求 0260，设计第 14.6 节）：一句话加「看详情」
const PLUGIN_PROBLEM_TITLES = {
  'plugin-stopped-by-problem': 'pluginStoppedByProblem',
  'plugin-damaged': 'pluginDamaged',
  'plugin-incompatible': 'pluginIncompatible',
  'plugin-waiting': 'pluginWaiting',
} as const satisfies Partial<Record<WaitingContent['status'], string>>;

type NotInstalled = Extract<WaitingContent, { status: 'plugin-not-installed' }>;

/**
 * 这台主机没装这个插件（需求 0260，设计第 7.2 节）：「需要插件 <名字>」，卸载过的带「（已卸载）」；总清单里能装的「安装」（在
 * 设置里装的那一步亲手确认），装不了的「看详情」。
 */
function NotInstalledNotice(props: { readonly content: NotInstalled }): ReactNode {
  const { content } = props;
  const text = useText(messages);
  const display = useDisplayText();
  const settingsEntry = useShellService(settingsEntryContract);
  const { reportFailure } = useShellService(notificationsContract);
  const plugin = display(content.pluginName);
  const title = content.isUninstalled ? text.pluginNeededUninstalled : text.pluginNeeded;
  const install = (): void => {
    settingsEntry.installPlugin(content.pluginId).catch(reportFailure);
  };
  return (
    <Notice title={formatMessage(title, { plugin })}>
      {content.canInstall ? (
        <Button onClick={install}>{text.installPlugin}</Button>
      ) : (
        <DetailsButton pluginId={content.pluginId} />
      )}
    </Notice>
  );
}

// 「看详情」：打开到这个插件在「插件」页签里的详情
function DetailsButton(props: { readonly pluginId: string }): ReactNode {
  const text = useText(messages);
  const settingsEntry = useShellService(settingsEntryContract);
  const { reportFailure } = useShellService(notificationsContract);
  return (
    <Button
      onClick={() => {
        settingsEntry.openPluginDetail(props.pluginId).catch(reportFailure);
      }}
    >
      {text.pluginDetails}
    </Button>
  );
}

function isPluginProblem(
  content: WaitingContent,
): content is Extract<WaitingContent, { status: keyof typeof PLUGIN_PROBLEM_TITLES }> {
  return Object.hasOwn(PLUGIN_PROBLEM_TITLES, content.status);
}

/**
 * 组件没挂上时的占位（需求 0255、0260，设计第 7.2 节）：正在启动、没有插件提供、起不来、这会儿取不到、没登记、已停用、
 * 在更新、文件被改过、不兼容、在等服务、没装。内容原样留在存储里，组件挂上了页签自己变正常。
 */
function WaitingNotice(props: { readonly content: WaitingContent }): ReactNode {
  const { content } = props;
  const text = useText(messages);
  const display = useDisplayText();
  if (content.status === 'missing-component') {
    return <Notice title={formatMessage(text.noProvider, { component: content.componentId })} />;
  }
  if (content.status === 'plugin-not-installed') {
    return <NotInstalledNotice content={content} />;
  }
  const plugin = display(content.pluginName);
  if (isPluginProblem(content)) {
    return (
      <Notice title={formatMessage(text[PLUGIN_PROBLEM_TITLES[content.status]], { plugin })}>
        <DetailsButton pluginId={content.pluginId} />
      </Notice>
    );
  }
  if (content.status === 'plugin-failed') {
    return (
      <Notice
        title={formatMessage(text.pluginFailed, { plugin })}
        detail={diagnosticDetail(content.diagnostic, text.pluginStartTimeout)}
      />
    );
  }
  if (content.status === 'component-unregistered') {
    return (
      <Notice
        title={formatMessage(text.componentUnregistered, { component: content.componentId })}
        detail={plugin}
      />
    );
  }
  return <Notice title={formatMessage(text[PLUGIN_TITLES[content.status]], { plugin })} />;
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
          // 页签对着的主机（需求 0255）：没记的不给，要主机的组件自己画「关掉重开」
          ...(content.hostId === undefined ? {} : { hostId: content.hostId }),
        })}
      </ShortcutScopeProvider>
    </RenderErrorBoundary>
  );
}

/**
 * 一个页签、一张设置卡的内容：画它的视图；建模型中、建失败、组件没挂上（按插件到了哪一步）、存下来的内容比组件新、模型暂停时
 * 显示对应的占位。
 * 只读时视图拿到 `isReadOnly`，把输入框禁掉。
 */
export function TabContentView(props: ContentSituation & { readonly tabId: TabId }): ReactNode {
  const { tabId, ...situation } = props;
  const { runtime } = useWorkbench();
  const text = useText(messages);
  const { content, isActive } = useContent(tabId);
  if (content === undefined || content.status === 'loading') {
    return null;
  }
  if (content.status === 'failed') {
    return (
      <Notice title={text.contentError}>
        <Button onClick={() => runtime.componentHost.retry(tabId)}>{text.retry}</Button>
      </Notice>
    );
  }
  if (isWaitingContent(content)) {
    return <WaitingNotice content={content} />;
  }
  // 存下来的内容比组件新：打不开，内容原样留在存储里
  if (content.status === 'newer-content') {
    return <Notice title={text.contentMissing} detail={content.componentId} />;
  }
  // 暂停的页签不挂视图：视口外的卡、切走的画布不占渲染
  if (!isActive) {
    return null;
  }
  return <ReadyView content={content} {...situation} />;
}
