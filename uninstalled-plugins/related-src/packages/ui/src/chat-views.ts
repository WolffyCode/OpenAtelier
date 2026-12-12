import type {
  ChatItem,
  ChatRenderSubject,
  ChatSessionInfo,
  JsonValue,
  PermissionRequest,
  ProviderChoice,
  ProviderInfo,
  ViewSlot,
} from '@openatelier/sdk';
import type { ReactNode } from 'react';

/** 条目渲染器能做的事：都由 agent对话框绑定好，渲染器自己不调后台。 */
export interface ChatItemActions {
  copy(text: string): void;
  /** 展开或折叠这一条；展开了哪些记在 agent对话框上，同一个对话开在几处各记各的。 */
  setExpanded(isExpanded: boolean): void;
}

/** 条目渲染器拿到的东西。 */
export interface ChatItemViewProps {
  /** 这一条，已经过协议和渲染器自己 `schema` 的校验。 */
  readonly item: ChatItem;
  readonly session: ChatSessionInfo;
  /** 这一条还在长：它是时间线上最后一条，对话正在跑。正在出字的光标、「在思考…」只在这时画。 */
  readonly isStreaming: boolean;
  readonly isExpanded: boolean;
  readonly actions: ChatItemActions;
}

/** 待处理请求渲染器能做的事：只在用户真的点了的时候调，后台只接受用户操作发来的回答。 */
export interface PendingRequestActions {
  /** 允许；请求自带按钮时带上按下的那个。 */
  approve(actionId?: string): void;
  deny(reason?: string): void;
  /** 提问的回答：按请求的工具要的格式写进参数里交回去。 */
  answer(input: Readonly<Record<string, JsonValue>>): void;
}

/** 待处理请求渲染器拿到的东西。 */
export interface PendingRequestViewProps {
  readonly request: PermissionRequest;
  readonly session: ChatSessionInfo;
  readonly actions: PendingRequestActions;
}

/** 输入区控件能做的事。 */
export interface ComposerActions {
  /** 在输入框的光标处插入一段文字。 */
  insertText(text: string): void;
  /**
   * 换 CLI、模型、强度、模式：草稿时改草稿的选择；对话里换 CLI 是暂存一次切换，随下一条消息提交。
   * 对话里改模型、强度、模式还不支持，控件按 `session.isDraft` 自己禁掉。
   */
  setChoice(choice: ProviderChoice): void;
}

/** 输入区控件拿到的东西。 */
export interface ComposerControlViewProps {
  readonly session: ChatSessionInfo;
  /** 输入框里现在的文字，只读。 */
  readonly draftText: string;
  /** 现在的选择：草稿时是草稿的，对话里是对话的（有暂存的切换时是暂存的）；还没选时为 `null`。 */
  readonly choice: ProviderChoice | null;
  /** `choice` 是暂存的：要换到别的 CLI，跟着下一条消息提交。 */
  readonly isSwitchStaged: boolean;
  /** 这台 host 上的 CLI 和它们的模型、强度、模式；还没取到时为 `null`。 */
  readonly providers: readonly ProviderInfo[] | null;
  /** 换到这个模型提供方会用的模型、强度、模式（上次用的，没用过就是默认的）；没有这个模型提供方时为 `null`。翻看时用。 */
  readonly recallChoice: (providerId: string) => ProviderChoice | null;
  /**
   * 换到这个 CLI 会停在哪：它上次用的模型提供方（没用过、或者现在用不了就是它官方那一项），连同那个模型提供方上次的模型、强度、模式；
   * 没有这个 CLI 时为 `null`。翻看时用。
   */
  readonly recallCli: (cli: string) => ProviderChoice | null;
  readonly actions: ComposerActions;
}

/** 兜底渲染器拿到的东西：所有候选都不能用、或者没有渲染器认这一类时，原样显示数据。 */
export interface ChatFallbackViewProps {
  readonly subject: ChatRenderSubject;
}

// 用方法签名取函数类型：参数按双向协变检查，各种视图才能放进同一张表
type ViewComponent<Props> = { render(props: Props): ReactNode }['render'];

function createViewKind<Props>() {
  const componentsBySlot = new WeakMap<ViewSlot, ViewComponent<Props>>();
  return {
    wrap: (component: ViewComponent<Props>): ViewSlot => {
      const slot: ViewSlot = { platform: 'web' };
      componentsBySlot.set(slot, component);
      return slot;
    },
    componentOf: (slot: ViewSlot): ViewComponent<Props> | undefined => componentsBySlot.get(slot),
  };
}

const itemViews = createViewKind<ChatItemViewProps>();
const requestViews = createViewKind<PendingRequestViewProps>();
const composerViews = createViewKind<ComposerControlViewProps>();

/** 把一个 React 组件包成条目渲染器的视图，放进 `defineChatRenderer` 的 `view.web`。 */
export function chatItemView(component: ViewComponent<ChatItemViewProps>): ViewSlot {
  return itemViews.wrap(component);
}

/** 把一个 React 组件包成待处理请求渲染器的视图，放进 `defineChatRenderer` 的 `view.web`。 */
export function pendingRequestView(component: ViewComponent<PendingRequestViewProps>): ViewSlot {
  return requestViews.wrap(component);
}

/** 把一个 React 组件包成输入区控件的视图，放进 `defineComposerControl` 的 `view.web`。 */
export function composerControlView(component: ViewComponent<ComposerControlViewProps>): ViewSlot {
  return composerViews.wrap(component);
}

/** 取出条目渲染器视图里的组件；不是 {@link chatItemView} 产出的返回 `undefined`。 */
export const chatItemComponentOf = itemViews.componentOf;
/** 取出待处理请求渲染器视图里的组件；不是 {@link pendingRequestView} 产出的返回 `undefined`。 */
export const pendingRequestComponentOf = requestViews.componentOf;
/** 取出输入区控件视图里的组件；不是 {@link composerControlView} 产出的返回 `undefined`。 */
export const composerControlComponentOf = composerViews.componentOf;
