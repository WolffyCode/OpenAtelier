import type { OverlaySession } from '@openatelier/client-core';
import type { DisplayText } from '@openatelier/sdk';
import {
  Button,
  themeTokens,
  RenderErrorBoundary,
  ShortcutScopeProvider,
  useDisplayText,
  useModelState,
  useText,
  webViewComponentOf,
  type ContentSize,
} from '@openatelier/ui';
import {
  createElement,
  useCallback,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { messages } from '../messages.ts';
import { OVERLAY_SCOPE_KEY } from '../shortcuts/workbench-shortcuts.tsx';
import { useWorkbench } from '../workbench-context.ts';
import { OverlayFrame } from './overlay-frame.tsx';
import styles from './overlay.module.css';

const ALERT_ROLE = 'alert';
const POPUP_LAYER = 'popup';
// 弹层不在画布的格子上，没有列数行数
const OFF_GRID = { cols: 0, rows: 0 } as const;
const NO_SIZE: ContentSize = { width: 0, height: 0, ...OFF_GRID };

function useCurrentOverlay(): OverlaySession | undefined {
  const { runtime } = useWorkbench();
  const subscribe = useCallback(
    (listener: () => void) => runtime.overlays.subscribe(listener),
    [runtime],
  );
  return useSyncExternalStore(subscribe, () => runtime.overlays.current());
}

/** 弹层框此刻的像素大小，交给视图；窗口变了跟着变。 */
function useBoxSize(element: HTMLElement | null): ContentSize {
  const [size, setSize] = useState(NO_SIZE);
  useLayoutEffect(() => {
    if (element === null) {
      return undefined;
    }
    const measure = (): void => {
      const { width, height } = element.getBoundingClientRect();
      setSize({ width, height, ...OFF_GRID });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return size;
}

// 无障碍名是插件算的，算不出来就用弹层 id 顶上，不让整个工作台跟着出错
function titleOf(
  session: OverlaySession,
  state: unknown,
  onError: (message: string, error: unknown) => void,
): DisplayText {
  try {
    return session.overlay.title(state);
  } catch (error) {
    onError(`弹层 ${session.overlay.id} 的标题算不出来`, error);
    return session.overlay.id;
  }
}

/** 弹层框里面：插件的视图，渲染出错或者没有浏览器视图时换成一句提示和「取消」。 */
function OverlayContent(props: {
  readonly session: OverlaySession;
  readonly size: ContentSize;
  readonly onDismiss: () => void;
}): ReactNode {
  const { session, size, onDismiss } = props;
  const { runtime, platform } = useWorkbench();
  const text = useText(messages);
  const reportError = useCallback(
    (message: string, error: unknown) => runtime.reportError(message, error),
    [runtime],
  );
  const View = webViewComponentOf(session.overlay.views.web);
  const fallback = (
    <div className={styles.overlayNotice} role={ALERT_ROLE}>
      {text.contentError}
      <Button onClick={onDismiss}>{text.cancel}</Button>
    </div>
  );
  if (View === undefined) {
    return fallback;
  }
  return (
    <RenderErrorBoundary
      onError={(error) => runtime.reportError(`弹层 ${session.overlay.id} 的视图渲染出错了`, error)}
      renderFallback={() => fallback}
    >
      {/* 弹层声明的快捷键：它开着时是最里层，外层的键不往下走（需求 0045） */}
      <ShortcutScopeProvider
        scopeKey={OVERLAY_SCOPE_KEY}
        owner={session.overlay.id}
        layer={POPUP_LAYER}
        shortcuts={session.overlay.shortcuts}
        model={session.model}
        onError={reportError}
      >
        {createElement(View, {
          model: session.model,
          size,
          isFocused: true,
          isActive: true,
          // 弹层不写画布，只读的页面上也照常能用，视图不用禁掉输入框
          isReadOnly: false,
          theme: themeTokens,
          platform,
        })}
      </ShortcutScopeProvider>
    </RenderErrorBoundary>
  );
}

function OpenOverlay(props: { readonly session: OverlaySession }): ReactNode {
  const { session } = props;
  const { runtime } = useWorkbench();
  const display = useDisplayText();
  const state = useModelState(session.model);
  const title = useMemo(
    () => titleOf(session, state, (message, error) => runtime.reportError(message, error)),
    [session, state, runtime],
  );
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const size = useBoxSize(box);
  const dismiss = useCallback(() => runtime.overlays.dismiss(), [runtime]);
  return (
    <OverlayFrame
      label={display(title)}
      onDismiss={dismiss}
      onEscape={dismiss}
      boxClassName={styles.overlayBox}
      onBox={setBox}
    >
      <OverlayContent session={session} size={size} onDismiss={dismiss} />
    </OverlayFrame>
  );
}

/** 插件弹层（需求 0035）：开着时盖住整个工作台，遮罩上居中画弹层的视图；点遮罩、按 Esc 取消。 */
export function PluginOverlay(): ReactNode {
  const session = useCurrentOverlay();
  if (session === undefined) {
    return null;
  }
  return <OpenOverlay session={session} />;
}
