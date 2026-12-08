import type { AgentId, ChatItem, HostId, PermissionRequest } from '@openatelier/protocol';
import type { z } from 'zod';
import type { ViewSlot } from './component.ts';
import { assertTypeId } from './type-id.ts';

/**
 * 条目和待处理请求的数据版本。协议 V1 冻结的结构都是第 1 版，条目上还没有按类的版本号；
 * 协议给条目带上版本号以后，{@link chatItemSubject} 改读条目上的。
 */
export const CHAT_DATA_VERSION = 1;

/** 待处理请求的种类在渲染器里的写法：`request.<种类>`，跟条目的 `tool.edit` 这类写法同一个命名空间。 */
const REQUEST_KIND_PREFIX = 'request.';
const TOOL_KIND_PREFIX = 'tool.';

/**
 * 一条条目或一个待处理请求交给登记表匹配时的样子。`data` 是交给渲染器 `schema` 校验的部分：
 * 条目是它的 `data`，请求是整个请求。
 */
export interface ChatRenderSubject {
  /** 条目的种类（`tool.edit`、`message.assistant`……）或 `request.<种类>`（`request.plan`……）。 */
  readonly kind: string;
  readonly version: number;
  /** 原始工具名：工具调用条目是 `data.name`，请求是它要用的工具名；别的条目为 `null`。 */
  readonly toolName: string | null;
  /** 出自哪个 CLI。 */
  readonly cli: string | null;
  readonly data: unknown;
}

function toolNameOf(item: ChatItem): string | null {
  const { data } = item;
  if (!item.kind.startsWith(TOOL_KIND_PREFIX) || !('name' in data)) {
    return null;
  }
  return data.name;
}

/** 条目交给登记表匹配时的样子，见 {@link ChatRenderSubject}。 */
export function chatItemSubject(item: ChatItem): ChatRenderSubject {
  return {
    kind: item.kind,
    version: CHAT_DATA_VERSION,
    toolName: toolNameOf(item),
    cli: item.provider,
    data: item.data,
  };
}

/** 待处理请求交给登记表匹配时的样子：种类写成 `request.<种类>`，见 {@link ChatRenderSubject}。 */
export function pendingRequestSubject(request: PermissionRequest): ChatRenderSubject {
  return {
    kind: `${REQUEST_KIND_PREFIX}${request.kind}`,
    version: CHAT_DATA_VERSION,
    toolName: request.name,
    cli: request.provider,
    data: request,
  };
}

/** 渲染器认哪些条目或请求。`kind`、`toolName`、`cli` 都可以用 `*` 通配，比如 `tool.*`。 */
export interface ChatRendererMatch {
  readonly kind: string;
  /** 认哪些数据版本，至少一个。 */
  readonly versions: readonly number[];
  /** 只认这个原始工具名。 */
  readonly toolName?: string;
  /** 只认这个 CLI 的。 */
  readonly cli?: string;
}

/** 一个条目或待处理请求的渲染器：认哪些、比协议更严的校验、怎么画。 */
export interface ChatRendererDefinition {
  /** `<插件 id>/<名字>`，比如 `alice.diff-pro/edit`。`openatelier.` 开头的插件是自带的。 */
  readonly id: string;
  readonly match: ChatRendererMatch;
  /** 只在第三方渲染器之间打平时用：大的优先。 */
  readonly priority: number;
  /** 比协议更严的校验；不过就让给下一个候选。 */
  readonly schema: z.ZodType | null;
  /** 条目用 `@openatelier/ui` 的 `chatItemView()`，请求用 `pendingRequestView()`。 */
  readonly view: { readonly web: ViewSlot };
}

/** {@link defineChatRenderer} 的参数：`priority`、`schema` 可以不写。 */
export interface ChatRendererSpec {
  readonly id: string;
  readonly match: ChatRendererMatch;
  readonly priority?: number;
  readonly schema?: z.ZodType;
  readonly view: { readonly web: ViewSlot };
}

function isDataVersion(version: number): boolean {
  return Number.isInteger(version) && version >= 1;
}

/**
 * 定义一个条目或待处理请求的渲染器，交给 `ctx.chatRenderers.register`。
 * @throws id 写法不对、`match.kind` 为空、`match.versions` 为空或不是正整数时
 */
export function defineChatRenderer(spec: ChatRendererSpec): ChatRendererDefinition {
  assertTypeId(spec.id, '渲染器');
  if (spec.match.kind === '') {
    throw new Error(`渲染器 ${spec.id} 的 match.kind 不能为空`);
  }
  const { versions } = spec.match;
  if (versions.length === 0 || !versions.every(isDataVersion)) {
    throw new Error(`渲染器 ${spec.id} 的 match.versions 要列出认的数据版本，都是正整数`);
  }
  return {
    id: spec.id,
    match: spec.match,
    priority: spec.priority ?? 0,
    schema: spec.schema ?? null,
    view: spec.view,
  };
}

/** 输入区的插槽：选择器那一排、附件区、输入框上方（排队、切换提示这类）。 */
export const COMPOSER_SLOTS = ['toolbar', 'attachments', 'above-input'] as const;

/** 输入区的插槽，见 {@link COMPOSER_SLOTS}。 */
export type ComposerSlot = (typeof COMPOSER_SLOTS)[number];

/** 渲染器和输入区控件能看到的对话信息，只读。 */
export interface ChatSessionInfo {
  readonly hostId: HostId;
  readonly agentId: AgentId;
  /** 现在用的 CLI；草稿还没选时为 `null`。 */
  readonly cli: string | null;
  readonly model: string | null;
  /** 对话跑在哪个目录里；草稿还没选目录时为 `null`。 */
  readonly cwd: string | null;
  /** 对话所在 host 的主目录，路径缩成 `~/…` 时用（`shortPathOf`）；不知道时为 `null`（还没取到或取不到）。 */
  readonly homePath: string | null;
  readonly isDraft: boolean;
}

/** 输入区的一个控件：放在哪个插槽、排第几、什么时候出现、怎么画。 */
export interface ComposerControlDefinition {
  /** `<插件 id>/<名字>`。 */
  readonly id: string;
  readonly slot: ComposerSlot;
  /** 同一个插槽里从小到大排，一样大时按 id。 */
  readonly order: number;
  /** 什么时候出现；没写就一直在。它抛错时当成不出现。 */
  readonly when: ((session: ChatSessionInfo) => boolean) | null;
  /** 用 `@openatelier/ui` 的 `composerControlView()`。 */
  readonly view: { readonly web: ViewSlot };
}

/** {@link defineComposerControl} 的参数：`order`、`when` 可以不写。 */
export interface ComposerControlSpec {
  readonly id: string;
  readonly slot: ComposerSlot;
  readonly order?: number;
  readonly when?: (session: ChatSessionInfo) => boolean;
  readonly view: { readonly web: ViewSlot };
}

/**
 * 定义一个输入区控件，交给 `ctx.chatRenderers.addComposerControl`。
 * @throws id 写法不对、插槽不认识时
 */
export function defineComposerControl(spec: ComposerControlSpec): ComposerControlDefinition {
  assertTypeId(spec.id, '输入区控件');
  if (!COMPOSER_SLOTS.includes(spec.slot)) {
    throw new Error(`输入区控件 ${spec.id} 的插槽 ${spec.slot} 不认识`);
  }
  return {
    id: spec.id,
    slot: spec.slot,
    order: spec.order ?? 0,
    when: spec.when ?? null,
    view: spec.view,
  };
}

/** 渲染范围的选项。 */
export interface ChatRenderScopeOptions {
  /** 主人指定的：某一类用哪个渲染器（`{ 'tool.edit': 'alice.diff-pro/edit' }`）。 */
  readonly preferences?: Readonly<Record<string, string>>;
}

/**
 * 一张 agent对话框的渲染范围：按优先级挑候选、记这张卡里谁出过错。出错停用只在这张卡里算，
 * 换一张卡、或者渲染器重新登记（插件重新加载）都从头算。
 */
export interface ChatRenderScope {
  /**
   * 这一条在这张卡里能用的渲染器，按优先级排好：主人指定的 → 更具体的 → 第三方 → `priority` 和 id。
   * 数据版本不认、`schema` 不过、在这张卡里已停用的不在里面。兜底渲染器不在里面，由界面放在最后。
   */
  candidatesFor(subject: ChatRenderSubject): readonly ChatRendererDefinition[];
  /** 渲染器画这一条时出错了：记一次；同一个渲染器在这张卡里第 3 次出错就停用，通知重新匹配。 */
  reportFailure(renderer: ChatRendererDefinition, subject: ChatRenderSubject, error: unknown): void;
  /** 输入区控件画的时候出错了：记日志；控件只隐藏它自己，不停用。 */
  reportControlFailure(control: ComposerControlDefinition, error: unknown): void;
  /** 这个插槽里该出现的输入区控件，按 `order`、id 排好。 */
  controlsFor(slot: ComposerSlot, session: ChatSessionInfo): readonly ComposerControlDefinition[];
  /** 换主人指定的渲染器（配置改了），通知重新匹配。 */
  setPreferences(preferences: Readonly<Record<string, string>>): void;
  /** 登记表变了、主人指定的换了、这张卡停用了某个渲染器，都调 `listener`；返回取消订阅的函数。 */
  subscribe(listener: () => void): () => void;
  /**
   * 变化的序号：每次通知前加一。界面拿它跟 `subscribe` 配合，订阅晚于变化时（比如同一次提交里别的条目
   * 先出错停用了渲染器）也能看出要重新匹配。
   */
  revision(): number;
  /** 卡关了：不再通知。 */
  dispose(): void;
}

/**
 * 渲染器登记表 `ctx.chatRenderers`：条目和待处理请求的渲染器、输入区控件。登记是插件的副作用：
 * 插件卸掉时自动撤掉，受影响的卡重新匹配。
 */
export interface ChatRendererRegistry {
  /**
   * 登记一个渲染器；返回撤掉登记的函数。
   * @throws 同一个渲染器 id 已经登记过时
   */
  register(renderer: ChatRendererDefinition): () => Promise<void>;
  /**
   * 往输入区的插槽里加一个控件；返回撤掉的函数。
   * @throws 同一个控件 id 已经加过时
   */
  addComposerControl(control: ComposerControlDefinition): () => Promise<void>;
  /** 给一张 agent对话框开一个渲染范围；卡关的时候调它的 `dispose()`。 */
  createScope(options?: ChatRenderScopeOptions): ChatRenderScope;
}
