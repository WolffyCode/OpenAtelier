import type { z } from 'zod';
import type { BivariantFunction } from './bivariant.ts';
import {
  assertShortcutContributions,
  type ShortcutContribution,
  type ViewSlot,
} from './component.ts';
import type { DisplayText } from '@openatelier/protocol';
import type { CommandSpecs, ModelDefinition } from './model.ts';

/**
 * 一个插件弹层：模型 + 视图 + 结果的 schema + 无障碍名。弹层 id 就是它模型的类型 id。
 * 打开时的参数就是模型的 `params`；模型在命令里调 `ctx.overlays.resolve(结果)` 或 `ctx.overlays.cancel()` 关掉它。
 */
export interface OverlayDefinition<
  State = unknown,
  Specs extends CommandSpecs = CommandSpecs,
  Result = unknown,
> {
  readonly id: string;
  /** 快捷键清单里这一组叫什么（需求 0048）：`title` 要有模型状态才算得出来。不写就用 id。 */
  readonly name?: DisplayText | undefined;
  readonly model: ModelDefinition<State, Specs>;
  /** `resolve` 交回的结果按它校验，校验后的值就是 `open` 兑现的结果。 */
  readonly result: z.ZodType<Result>;
  readonly views: { readonly web: ViewSlot };
  /** 弹层的无障碍名，从模型状态算出来。 */
  readonly title: BivariantFunction<[state: State], DisplayText>;
  /** 弹层开着时的快捷键（需求 0045）：弹层是最里层，它没声明的键不往外层走。 */
  readonly shortcuts: readonly ShortcutContribution<Specs>[];
}

/** {@link defineOverlay} 的参数：名字、快捷键可以不写。 */
export interface OverlaySpec<State, Specs extends CommandSpecs, Result> {
  readonly name?: DisplayText;
  readonly model: ModelDefinition<State, Specs>;
  readonly result: z.ZodType<Result>;
  readonly views: { readonly web: ViewSlot };
  readonly title: BivariantFunction<[state: State], DisplayText>;
  readonly shortcuts?: readonly ShortcutContribution<Specs>[];
}

/**
 * 定义一个插件弹层。弹层的 id 取模型的类型 id，类型 id 的写法已经由 `defineModel` 查过。
 * @throws 快捷键的 id 重复、指向不存在的命令、写法不对、重复时
 */
export function defineOverlay<State, Specs extends CommandSpecs, Result>(
  spec: OverlaySpec<State, Specs, Result>,
): OverlayDefinition<State, Specs, Result> {
  const shortcuts = spec.shortcuts ?? [];
  assertShortcutContributions(shortcuts, spec.model);
  return {
    id: spec.model.type,
    name: spec.name,
    model: spec.model,
    result: spec.result,
    views: spec.views,
    title: spec.title,
    shortcuts,
  };
}

/**
 * 插件弹层 `ctx.overlays`：登记、打开，以及弹层的模型交回结果。同一时间只有一个弹层；弹层是模态的，盖在整个工作台上，
 * 不写画布，只读的页面也能开。跨插件不直接开别人的弹层，走对方提供的服务（比如 `ctx.filePicker`）。
 */
export interface OverlayService {
  /**
   * 登记一个弹层；返回撤掉登记的函数。登记是调用方 fiber 上的副作用，插件卸掉时自动撤掉；撤掉时它正开着，就关掉、兑现成 `null`。
   * @throws 同一个弹层 id 已经登记过时
   */
  register(overlay: OverlayDefinition): () => Promise<void>;
  /**
   * 打开一个弹层：按模型的 `params` 校验参数，建模型（挂在工作台根上，不在哪张画布下）、画出来。模型调 `resolve` 时兑现成
   * 按 `result` 校验过的结果，调 `cancel`、用户按 Esc 或点遮罩时兑现成 `null`；关掉后模型销毁，焦点回到打开之前的地方。
   * @throws（Promise 失败）弹层没登记、参数不合 schema、模型建不起来、已经有一个弹层开着时（开着的那个不受影响）
   */
  open<Result>(
    overlay: OverlayDefinition<unknown, CommandSpecs, Result>,
    params: unknown,
  ): Promise<Result | null>;
  /**
   * 交回结果、关掉弹层。是哪个弹层由框架从调用方的 fiber 认，只能在开着的弹层的模型里调。
   * @throws 不在开着的弹层的模型里调、结果不合 `result` schema 时；这时弹层不关
   */
  resolve(result: unknown): void;
  /**
   * 取消、关掉弹层，`open` 兑现成 `null`。跟 `resolve` 一样只能在开着的弹层的模型里调。
   * @throws 不在开着的弹层的模型里调时
   */
  cancel(): void;
}

declare module 'cordis' {
  interface Context {
    overlays: OverlayService;
  }
}
