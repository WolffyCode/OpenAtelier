import {
  chatItemSubject,
  formatMessage,
  pendingRequestSubject,
  type ChatRendererDefinition,
  type ChatRenderScope,
  type ChatRenderSubject,
  type ComposerSlot,
  type ViewSlot,
} from '@openatelier/sdk';
import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import {
  chatItemComponentOf,
  composerControlComponentOf,
  pendingRequestComponentOf,
  type ChatFallbackViewProps,
  type ChatItemViewProps,
  type ComposerControlViewProps,
  type PendingRequestViewProps,
} from './chat-views.ts';
import styles from './chat-slots.module.css';
import { RenderErrorBoundary } from './error-boundary.tsx';
import { useText } from './i18n.tsx';
import { messages } from './messages.ts';

type ViewComponent<Props> = { render(props: Props): ReactNode }['render'];

const ChatFallbackContext = createContext<ViewComponent<ChatFallbackViewProps> | null>(null);

/**
 * 给下面的 agent对话框定兜底渲染器：所有候选都不能用、或者没有渲染器认这一类时用它。兜底渲染器归外壳，
 * 不是插件、不能替换；不在外壳里（比如插件自己的组件测试）时没有兜底，那一条什么都不画。
 */
export function ChatFallbackProvider(props: {
  readonly view: ViewComponent<ChatFallbackViewProps>;
  readonly children: ReactNode;
}): ReactNode {
  return <ChatFallbackContext value={props.view}>{props.children}</ChatFallbackContext>;
}

// 渲染范围一变（登记表变了、主人指定的换了、有渲染器停用了）就重画，重画时重新取候选。用外部状态的订阅方式，
// 订阅晚于变化时（同一次提交里前面的条目先停用了渲染器）React 也会再读一次序号，不会漏
function useRedrawOnScopeChange(scope: ChatRenderScope): void {
  const subscribe = useCallback((listener: () => void) => scope.subscribe(listener), [scope]);
  useSyncExternalStore(subscribe, () => scope.revision());
}

interface Failure {
  readonly renderer: ChatRendererDefinition;
  readonly error: unknown;
}

interface ChainProps<Props> {
  readonly scope: ChatRenderScope;
  readonly subject: ChatRenderSubject;
  readonly componentOf: (slot: ViewSlot) => ViewComponent<Props> | undefined;
  readonly viewProps: Props;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function FailureNotice(props: {
  readonly failures: readonly Failure[];
  readonly next: ChatRendererDefinition | undefined;
}): ReactNode {
  const text = useText(messages);
  const failed = props.failures.map((failure) => failure.renderer.id).join('、');
  const summary =
    props.next === undefined
      ? formatMessage(text.rendererFailedRaw, { failed })
      : formatMessage(text.rendererFailed, { failed, next: props.next.id });
  return (
    <details className={styles.failure}>
      <summary>{summary}</summary>
      {props.failures.map((failure) => (
        <pre key={failure.renderer.id} className={styles.failureDetail}>
          {errorText(failure.error)}
        </pre>
      ))}
    </details>
  );
}

// 按候选顺序画：这一个画的时候抛错，记一次、换下一个；都不行就用兜底。数据换了（条目原地更新）就从头试
function RendererChain<Props extends object>(props: ChainProps<Props>): ReactNode {
  const { scope, subject, componentOf, viewProps } = props;
  useRedrawOnScopeChange(scope);
  const Fallback = useContext(ChatFallbackContext);
  const [failures, setFailures] = useState<{ data: unknown; list: readonly Failure[] }>({
    data: subject.data,
    list: [],
  });
  const failedHere = failures.data === subject.data ? failures.list : [];
  const usable = scope.candidatesFor(subject).filter((renderer) => {
    const hasFailed = failedHere.some((failure) => failure.renderer === renderer);
    return !hasFailed && componentOf(renderer.view.web) !== undefined;
  });
  const [current] = usable;
  const View = current === undefined ? undefined : componentOf(current.view.web);
  const notice =
    failedHere.length === 0 ? null : <FailureNotice failures={failedHere} next={current} />;
  if (current === undefined || View === undefined) {
    return (
      <>
        {notice}
        {Fallback === null ? null : createElement(Fallback, { subject })}
      </>
    );
  }
  const onError = (error: unknown) => {
    scope.reportFailure(current, subject, error);
    setFailures({ data: subject.data, list: [...failedHere, { renderer: current, error }] });
  };
  return (
    <>
      {notice}
      <RenderErrorBoundary key={current.id} onError={onError} renderFallback={() => null}>
        {createElement(View, viewProps)}
      </RenderErrorBoundary>
    </>
  );
}

/** 时间线上的一条：交给登记表挑出来的渲染器画，出错换下一个候选，都不行就用兜底。 */
export function ChatItemSlot(
  props: { readonly scope: ChatRenderScope } & ChatItemViewProps,
): ReactNode {
  const { scope, ...viewProps } = props;
  const subject = useMemo(() => chatItemSubject(viewProps.item), [viewProps.item]);
  return (
    <RendererChain
      scope={scope}
      subject={subject}
      componentOf={chatItemComponentOf}
      viewProps={viewProps}
    />
  );
}

/** 一个待处理请求：跟条目一样交给登记表挑出来的渲染器画。 */
export function PendingRequestSlot(
  props: { readonly scope: ChatRenderScope } & PendingRequestViewProps,
): ReactNode {
  const { scope, ...viewProps } = props;
  const subject = useMemo(() => pendingRequestSubject(viewProps.request), [viewProps.request]);
  return (
    <RendererChain
      scope={scope}
      subject={subject}
      componentOf={pendingRequestComponentOf}
      viewProps={viewProps}
    />
  );
}

/** 输入区的一个插槽：按顺序画这里的控件；哪个控件出错只隐藏它自己。外面的排版由 agent对话框定。 */
export function ComposerControls(
  props: {
    readonly scope: ChatRenderScope;
    readonly slot: ComposerSlot;
  } & ComposerControlViewProps,
): ReactNode {
  const { scope, slot, ...viewProps } = props;
  useRedrawOnScopeChange(scope);
  return scope.controlsFor(slot, viewProps.session).map((control) => {
    const View = composerControlComponentOf(control.view.web);
    if (View === undefined) {
      return null;
    }
    return (
      <RenderErrorBoundary
        key={control.id}
        onError={(error) => scope.reportControlFailure(control, error)}
        renderFallback={() => null}
      >
        {createElement(View, viewProps)}
      </RenderErrorBoundary>
    );
  });
}
