import type { z } from 'zod';
import type { DisplayText } from './messages.ts';
import type { CommandSpecs, ModelDefinition } from './model.ts';
import { assertOpensDeclaration, REVEAL_COMMAND, type OpensDeclaration } from './open.ts';
import { isShellShortcut, normalizeShortcut } from './shortcut.ts';
import { assertTypeId } from './type-id.ts';

/**
 * 一个平台上的视图。sdk 不带 React 和 DOM 的类型，所以它对 sdk 是不透明的：
 * 浏览器和桌面的视图由 `@openatelier/ui` 的 `webView()` 产出，由外壳取出来渲染。
 */
export interface ViewSlot {
  readonly platform: 'web';
}

/** 页签上显示的信息，都从模型状态算出来。出错时外壳用卡片类型的名字和图标顶上。 */
export interface TabInfo<State> {
  title(state: State): DisplayText;
  /** 图标名，见 `@openatelier/ui` 的图标表。 */
  icon(state: State): string;
  /** 有没有未保存的改动；为真时关闭这个页签要先确认。 */
  isDirty(state: State): boolean;
}

/** 以用户的身份调这个页签模型的一条命令。 */
export type CommandInvocation<Specs extends CommandSpecs> = {
  readonly [Name in keyof Specs & string]: {
    readonly command: Name;
    readonly input: z.input<Specs[Name]['input']>;
  };
}[keyof Specs & string];

/** 加进卡片标题栏右键菜单的一项，菜单里显示 `title`，点了调一条命令。 */
export type MenuContribution<Specs extends CommandSpecs> = CommandInvocation<Specs> & {
  readonly id: string;
  readonly title: DisplayText;
};

/**
 * 卡片有焦点时按下 `key`，调一条命令。`key` 是单键（`KeyboardEvent.key` 的值，比如 `+`），或者组合键
 * （`Ctrl+0`、`Alt+Shift+F`、`Meta+K`，写法见 {@link normalizeShortcut}）。单键在卡里的文字框里打字时不算；
 * 带 ⌘、Ctrl、Alt 的组合键在文字框里也算。外壳占用的键（`SHELL_SHORTCUTS`）不能声明（需求 0025）。
 */
export type ShortcutContribution<Specs extends CommandSpecs> = CommandInvocation<Specs> & {
  readonly key: string;
};

/**
 * 一个组件：模型 + 视图 + 页签信息 + 会打开和能接的场景 + 菜单和快捷键。组件 id 就是它模型的类型 id。
 */
export interface ComponentDefinition<State = unknown, Specs extends CommandSpecs = CommandSpecs> {
  readonly id: string;
  readonly model: ModelDefinition<State, Specs>;
  readonly views: { readonly web: ViewSlot };
  readonly tab: TabInfo<State>;
  /** 会打开哪些场景和出厂默认的跳转；声明的顺序就是联动设置里各行的顺序。 */
  readonly opens: OpensDeclaration;
  /** 能接哪些场景（场景 id）。 */
  readonly accepts: readonly string[];
  readonly menus: readonly MenuContribution<Specs>[];
  readonly shortcuts: readonly ShortcutContribution<Specs>[];
}

/** {@link defineComponent} 的参数：会打开和能接的场景、菜单和快捷键都可以不写。 */
export interface ComponentSpec<State, Specs extends CommandSpecs> {
  readonly model: ModelDefinition<State, Specs>;
  readonly views: { readonly web: ViewSlot };
  readonly tab: TabInfo<State>;
  readonly opens?: OpensDeclaration;
  /** 非空时模型必须实现 `identity` 和标准命令 `reveal`（{@link REVEAL_COMMAND}）。 */
  readonly accepts?: readonly string[];
  readonly menus?: readonly MenuContribution<Specs>[];
  readonly shortcuts?: readonly ShortcutContribution<Specs>[];
}

// 外壳打开到它时要靠 identity 找已经开着的页签、调 reveal 交代提示，缺了就只能在打开的那一刻才出错
function assertAcceptable<State, Specs extends CommandSpecs>(
  spec: ComponentSpec<State, Specs>,
  accepts: readonly string[],
): void {
  accepts.forEach((kind) => assertTypeId(kind, `组件 ${spec.model.type} 能接的场景`));
  const hasReveal = Object.hasOwn(spec.model.commands, REVEAL_COMMAND);
  const isMissingParts = spec.model.identity === undefined || !hasReveal;
  if (accepts.length > 0 && isMissingParts) {
    throw new Error(
      `组件 ${spec.model.type} 能接场景，它的模型就要实现 identity 和命令 ${REVEAL_COMMAND}`,
    );
  }
}

/**
 * 定义一个组件。外壳管卡片的框、标题栏、页签条和所有布局操作；组件只管内容区里画什么。
 * @throws 菜单项的 id 或快捷键重复、指向不存在的命令时；快捷键写法不对、是外壳占用的键时；
 *   场景 id、组名写法不对时；能接场景的模型没实现 `identity` 或 `reveal` 时
 */
export function defineComponent<State, Specs extends CommandSpecs>(
  spec: ComponentSpec<State, Specs>,
): ComponentDefinition<State, Specs> {
  const opens = spec.opens ?? {};
  const accepts = spec.accepts ?? [];
  const menus = spec.menus ?? [];
  const shortcuts = spec.shortcuts ?? [];
  assertOpensDeclaration(opens, spec.model.type);
  assertAcceptable(spec, accepts);
  const commandNames = new Set(Object.keys(spec.model.commands));
  const invocations = [...menus, ...shortcuts];
  const unknownCommand = invocations.find((invocation) => !commandNames.has(invocation.command));
  if (unknownCommand !== undefined) {
    throw new Error(
      `组件 ${spec.model.type} 的菜单或快捷键指向不存在的命令 ${unknownCommand.command}`,
    );
  }
  assertUnique(
    menus.map((menu) => menu.id),
    `组件 ${spec.model.type} 的菜单项 id`,
  );
  assertCardShortcuts(
    shortcuts.map((shortcut) => shortcut.key),
    spec.model.type,
  );
  return {
    id: spec.model.type,
    model: spec.model,
    views: spec.views,
    tab: spec.tab,
    opens,
    accepts,
    menus,
    shortcuts,
  };
}

// 规整完再比重复：`ctrl+0` 和 `Ctrl+0` 是同一个键
function assertCardShortcuts(keys: readonly string[], componentType: string): void {
  const reserved = keys.find((key) => isShellShortcut(key));
  if (reserved !== undefined) {
    throw new Error(`组件 ${componentType} 的快捷键 ${reserved} 是外壳占用的键，卡片不能用`);
  }
  assertUnique(keys.map(normalizeShortcut), `组件 ${componentType} 的快捷键`);
}

function assertUnique(values: readonly string[], usage: string): void {
  const duplicate = values.find((value, index) => values.indexOf(value) !== index);
  if (duplicate !== undefined) {
    throw new Error(`${usage}重复了：${duplicate}`);
  }
}
