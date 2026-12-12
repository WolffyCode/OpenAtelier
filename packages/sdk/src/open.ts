import type { CardId, TabId } from './ids.ts';
import {
  displayTextSchema,
  jsonValueSchema,
  type DisplayText,
  type JsonValue,
} from '@openatelier/protocol';
import { z } from 'zod';
import { assertSettingsCardWidth, type SettingsCardWidth } from './settings.ts';
import { assertTypeId } from './type-id.ts';

/**
 * 画布上用的出厂跳转能带的显示名（需求 0152）：打开方说这是什么动作，联动设置里一个页签有几种打开时分得开、连线的标签
 * 也用它。不写时外壳用接收它的组件的名字、卡片类型的名字，都没有写「打开别的内容」，不显示场景 id。
 */
export interface OpenLabel {
  /** 这种打开叫什么，写成动作：「点开文件」「分叉对话」。不能是空的。 */
  readonly title?: DisplayText;
  /**
   * 图标名，见 `@openatelier/ui` 的图标表；不写时用接收它的卡片类型的。这里只查不是空的（`sdk` 拿不到图标表），
   * 图标表里认不出的名字按没写处理。
   */
  readonly icon?: string;
}

/**
 * 组件 `opens` 里一种场景的出厂默认跳转。画布上用：每次新增（`new`）、新增后固定（`bound`）；「选择已有」要指定一张卡，
 * 只能由用户在联动设置里选，所以不能当出厂默认。设置里用：在右边开下一张（`next`，需求 0048）。
 */
export type OpenDefault =
  | ({ readonly target: 'new' } & OpenLabel)
  | ({
      readonly target: 'bound';
      /** 同组的场景进同一张固定住的卡；不写就是这个场景单独一组。组名不许含 `/`。 */
      readonly group?: string;
    } & OpenLabel)
  | {
      /** 只在设置里有效：在发起的卡右边开下一张，原来右边的都收掉。 */
      readonly target: 'next';
      /** 新开的那张多宽；不写是 `form`。 */
      readonly width?: SettingsCardWidth;
    };

/** 组件会打开哪些场景，以及每种的出厂默认跳转。键是场景 id（`<插件 id>/<名字>`）。 */
export type OpensDeclaration = Readonly<Record<string, OpenDefault>>;

/** 打开请求：打开哪种场景（`kind`）的哪个东西（`target`），以及给接收方的提示（比如跳到第几行）。 */
export interface OpenRequest {
  readonly kind: string;
  /** 要打开的东西；接收它的组件按自己的 `params` schema 规范化后，就是新页签的参数。 */
  readonly target: JsonValue;
  readonly hints?: JsonValue | undefined;
  /** 打开到哪，不写就是 `'rule'`；见 {@link OpenPlacement}。 */
  readonly placement?: OpenPlacement | undefined;
}

/**
 * 打开到哪：`'rule'` 按发起页签的跳转规则定目标卡；`'new-card'` 这一次总是新开一张卡（「在新卡片中打开」，
 * 比如 ⇧↩、中键），不看跳转规则、不管别处是不是已经开着同一个东西，也不改规则、不记固定的目标卡（需求 0026）。
 */
export type OpenPlacement = 'rule' | 'new-card';

/** 打开请求的结果：新开了页签、切到了已经开着的，或者没打开以及为什么。 */
export type OpenResult =
  | { readonly status: 'opened' | 'focused'; readonly cardId: CardId; readonly tabId: TabId }
  | {
      readonly status: 'rejected';
      /**
       * 没有组件能接、当前只读、这个场景没在发起页签的组件 `opens` 里声明过，或者声明的跳转不能用在这儿
       * （`next` 只能在设置里用，`new`、`bound` 只能在画布上用）。
       */
      readonly reason: 'no-acceptor' | 'read-only' | 'undeclared-kind' | 'wrong-place';
    };

/** 画布上显示着某个东西的一个页签：在哪张卡上、是哪个页签。 */
export interface OpenLocation {
  readonly cardId: CardId;
  readonly tabId: TabId;
}

/** 切到一个页签的结果：切过去了，或者没切以及为什么。 */
export type FocusResult =
  | ({ readonly status: 'focused' } & OpenLocation)
  | {
      readonly status: 'rejected';
      /** 当前只读、发起页签那张画布上没有这张卡或者卡里没有这个页签。 */
      readonly reason: 'read-only' | 'not-found';
    };

/**
 * 打开服务 `ctx.open`：页签的模型要打开别的东西时调它。发起的是哪个页签由框架从调用方的上下文认出来，
 * 组件不用传；打开到哪张卡按这个页签的跳转规则定，请求里说了 `placement: 'new-card'` 就新开一张卡。
 * `locate`、`focus` 只看发起页签那张画布。
 *
 * 设置里的卡也用它（需求 0048）：按 `opens` 里的 `next` 在自己右边开下一张，右边已经是同一个东西就只交代 `reveal`，
 * `placement` 不起作用；`locate`、`focus` 只看发起的卡所在的那个设置页签。
 */
export interface OpenService {
  /**
   * 回 `opened`、`focused` 时，接收页签的模型已经建好（建不起来的也照样回）：调用方拿到结果就能放手交给它的东西——
   * 接收方在 `create` 或 `start` 里拿起的引用这时已经拿起了。
   * @throws（Promise 失败）认不出发起的页签、`target` 不合接收组件的参数 schema 时
   */
  request(request: OpenRequest): Promise<OpenResult>;
  /**
   * 画布上已经显示着这个东西的页签，按画布上卡和页签的顺序；没有时是空数组。认「已经开着」跟 `request` 是同一套
   * （接收组件的 identity）。只是读：不看发起组件的 `opens` 声明，只读的页面也照常返回。
   * @throws 认不出发起的页签时
   */
  locate(kind: string, target: JsonValue): OpenLocation[];
  /**
   * 切到这个页签，界面把画布滚过去并闪一下这张卡；有别的卡临时放大着先还原。只读的页面不切。
   * @throws（Promise 失败）认不出发起的页签时
   */
  focus(cardId: CardId, tabId: TabId): Promise<FocusResult>;
}

/** 能接场景的模型必须有的标准命令的名字：打开到它时外壳调它，输入是 `{ target, hints }`。 */
export const REVEAL_COMMAND = 'reveal';

/**
 * 标准命令 `reveal` 的声明：`params` 是这张卡的 params schema，`describe` 说这张卡收到 reveal 做什么。外壳交来的 `target`
 * 就是这张卡规范化过的 params，严格按它收（静态类型也是它）；`hints` 是发起方的建议、不是契约，发起方不知道最后由谁接，
 * 所以收任何 JSON 值，认哪几项由这张卡的实现定，认不出的当没给（设计 P87）。只是露出这张卡，风险 `read`；只有外壳调，
 * `internal`。
 */
export function revealCommandOf<Shape extends z.core.$ZodShape>(
  params: z.ZodObject<Shape>,
  describe: string,
) {
  return {
    input: z.object({ target: params.strict(), hints: jsonValueSchema }).strict(),
    output: z.void(),
    describe,
    visibility: 'internal',
    risk: 'read',
  } as const;
}

const GROUP_SEPARATOR = '/';

// 文字或每种语言的一份都不空；形状不对的也不算
function isFilledText(text: unknown): boolean {
  const parsed = displayTextSchema.safeParse(text);
  if (!parsed.success) {
    return false;
  }
  const texts = typeof parsed.data === 'string' ? [parsed.data] : Object.values(parsed.data);
  return texts.every((each) => each.trim() !== '');
}

function isIconName(icon: unknown): boolean {
  return typeof icon === 'string' && icon !== '';
}

// 插件不一定用 TypeScript 写，类型挡不住设置里的跳转写显示名、写成别的形状，这里再查一遍
function assertOpenLabel(rule: OpenDefault, usage: string): void {
  const title: unknown = 'title' in rule ? rule.title : undefined;
  const icon: unknown = 'icon' in rule ? rule.icon : undefined;
  if (rule.target === 'next' && (title !== undefined || icon !== undefined)) {
    throw new Error(`${usage} 是设置里往右开的，不显示在联动设置里，不能写 title、icon`);
  }
  if (title !== undefined && !isFilledText(title)) {
    throw new Error(`${usage} 的 title 要是不空的文字，或者每种语言都不空的一份`);
  }
  if (icon !== undefined && !isIconName(icon)) {
    throw new Error(`${usage} 的 icon 要是不空的图标名`);
  }
}

/** 组件给这种场景声明的出厂默认跳转，画布上用的、设置里用的都在内；没声明过时返回 `undefined`。 */
export function declaredOpenOf(opens: OpensDeclaration, kind: string): OpenDefault | undefined {
  return Object.hasOwn(opens, kind) ? opens[kind] : undefined;
}

/**
 * 检查组件的 `opens`：场景 id 的写法、组名不含 `/`（没写组的场景组 id 就是场景 id，含 `/`，两种才不会撞名）、
 * 设置里往右开的宽度、画布上用的显示名（需求 0152）。
 * @throws 写法不对时，错误信息里带上是哪个组件
 */
export function assertOpensDeclaration(opens: OpensDeclaration, componentId: string): void {
  for (const [kind, rule] of Object.entries(opens)) {
    assertTypeId(kind, `组件 ${componentId} 会打开的场景`);
    assertOpenLabel(rule, `组件 ${componentId} 的场景 ${kind}`);
    const group = rule.target === 'bound' ? rule.group : undefined;
    const isBadGroup = group !== undefined && (group === '' || group.includes(GROUP_SEPARATOR));
    if (isBadGroup) {
      throw new Error(`组件 ${componentId} 的场景 ${kind} 的组名「${group}」不能是空的、不许含 /`);
    }
    if (rule.target === 'next' && rule.width !== undefined) {
      assertSettingsCardWidth(rule.width, `组件 ${componentId} 的场景 ${kind} `);
    }
  }
}

declare module 'cordis' {
  interface Context {
    open: OpenService;
  }
}
