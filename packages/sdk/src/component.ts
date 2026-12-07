import type { z } from 'zod';
import { assertDefaultSize, type GridSize } from './grid.ts';
import type { DisplayText } from '@openatelier/protocol';
import type { CommandSpecs, ModelDefinition } from './model.ts';
import { assertOpensDeclaration, REVEAL_COMMAND, type OpensDeclaration } from './open.ts';
import { resolveShortcut, type KeyboardPlatform } from './shortcut.ts';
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

/**
 * 加进这个组件的页签右键菜单中间那段的一项（需求 0075），菜单里显示 `title`，点了调一条命令。
 * `when`、`isEnabled` 写成方法：登记表按 `ComponentDefinition<unknown>` 存组件，函数属性的参数会让它存不进去。
 */
export type MenuContribution<State, Specs extends CommandSpecs> = CommandInvocation<Specs> & {
  readonly id: string;
  readonly title: DisplayText;
  /** 同一组的挨着写；跟上一项不同组时，中间画一条分隔线。不写是默认组。 */
  readonly group?: string | undefined;
  /** 这会儿列不列；不写总列。跟这类东西无关的不列。 */
  when?(state: State): boolean;
  /** 这会儿能不能点；不写总能。跟它有关、只是这会儿做不了的灰着。 */
  isEnabled?(state: State): boolean;
  /** 同一个组件 `shortcuts` 里一条的 id：菜单右边写它生效的键，用户改了键跟着变。 */
  readonly shortcut?: string | undefined;
  /** 删东西的（移到废纸篓之类）：红字。 */
  readonly isDanger?: boolean | undefined;
};

/**
 * 组件或弹层声明的一条快捷键（需求 0045）。按键从里往外找：弹层 → 页签内容 → 焦点卡 → 全局，第一个声明了这个键的那一层接住；
 * 组件的快捷键在它的页签有焦点时算，弹层的在它开着时算。外壳的键也能声明，里层优先。
 * - `id`：在这个组件或弹层里唯一，完整 id 是 `<组件或弹层 id>:<id>`，用户改键、设置页都靠它；
 * - `title`：设置页、按钮提示上的名字；
 * - `keys`：默认键，单键（`KeyboardEvent.key` 的值，比如 `+`）或者组合键（`Mod+F`、`Ctrl+0`、`Alt+Shift+F`，写法见
 *   `normalizeShortcut`）。光标在文字框里时单键是打字、编辑文字的键归文字框，都不算；
 * - `command`、`input`：写了就调模型的这条命令；不写就交给视图，视图用 `@openatelier/ui` 的 `useShortcut` 接。
 */
export type ShortcutContribution<Specs extends CommandSpecs> = {
  readonly id: string;
  readonly title: DisplayText;
  readonly keys: readonly string[];
} & (CommandInvocation<Specs> | { readonly command?: undefined; readonly input?: undefined });

/**
 * 一个组件：模型 + 视图 + 页签信息 + 会打开和能接的场景 + 菜单和快捷键。组件 id 就是它模型的类型 id。
 */
export interface ComponentDefinition<State = unknown, Specs extends CommandSpecs = CommandSpecs> {
  readonly id: string;
  /** 快捷键清单里这一组叫什么（需求 0048）；不写就用指向它的卡片类型的名字，都没有用 id。 */
  readonly name?: DisplayText | undefined;
  /** 打开请求要给它新开一张卡时想要的大小；有卡片类型指向它时用卡片类型的。 */
  readonly defaultSize?: GridSize | undefined;
  readonly model: ModelDefinition<State, Specs>;
  readonly views: { readonly web: ViewSlot };
  readonly tab: TabInfo<State>;
  /** 会打开哪些场景和出厂默认的跳转；声明的顺序就是联动设置里各行的顺序。 */
  readonly opens: OpensDeclaration;
  /** 能接哪些场景（场景 id）。 */
  readonly accepts: readonly string[];
  readonly menus: readonly MenuContribution<State, Specs>[];
  readonly shortcuts: readonly ShortcutContribution<Specs>[];
}

/** {@link defineComponent} 的参数：名字、会打开和能接的场景、菜单和快捷键都可以不写。 */
export interface ComponentSpec<State, Specs extends CommandSpecs> {
  readonly name?: DisplayText;
  /** 不登记卡片类型、只靠打开请求打开的组件用它说想要多大；不写就用外壳的默认大小。 */
  readonly defaultSize?: GridSize;
  readonly model: ModelDefinition<State, Specs>;
  readonly views: { readonly web: ViewSlot };
  readonly tab: TabInfo<State>;
  readonly opens?: OpensDeclaration;
  /** 非空时模型必须实现 `identity` 和标准命令 `reveal`（{@link REVEAL_COMMAND}）。 */
  readonly accepts?: readonly string[];
  readonly menus?: readonly MenuContribution<State, Specs>[];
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
 * @throws 菜单项或快捷键的 id 重复、指向不存在的命令时；快捷键写法不对、重复时；
 *   场景 id、组名写法不对时；能接场景的模型没实现 `identity` 或 `reveal` 时；想要的大小不合规矩时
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
  assertCommandsExist(menus, spec.model);
  assertUnique(
    menus.map((menu) => menu.id),
    `组件 ${spec.model.type} 的菜单项 id`,
  );
  assertShortcutContributions(shortcuts, spec.model);
  assertMenuShortcutsDeclared(menus, shortcuts, spec.model.type);
  if (spec.defaultSize !== undefined) {
    assertDefaultSize(spec.defaultSize, `组件 ${spec.model.type}`);
  }
  return {
    id: spec.model.type,
    name: spec.name,
    defaultSize: spec.defaultSize,
    model: spec.model,
    views: spec.views,
    tab: spec.tab,
    opens,
    accepts,
    menus,
    shortcuts,
  };
}

function assertMenuShortcutsDeclared(
  menus: readonly { readonly shortcut?: string | undefined }[],
  shortcuts: readonly { readonly id: string }[],
  componentId: string,
): void {
  const declared = new Set(shortcuts.map((shortcut) => shortcut.id));
  const missing = menus.find((menu) => menu.shortcut !== undefined && !declared.has(menu.shortcut));
  if (missing?.shortcut !== undefined) {
    throw new Error(`${componentId} 的菜单项指向这个组件没声明的快捷键 ${missing.shortcut}`);
  }
}

function assertCommandsExist<State, Specs extends CommandSpecs>(
  invocations: readonly { readonly command?: string | undefined }[],
  model: ModelDefinition<State, Specs>,
): void {
  const unknownCommand = invocations.find(
    (invocation) =>
      invocation.command !== undefined && !Object.hasOwn(model.commands, invocation.command),
  );
  if (unknownCommand?.command !== undefined) {
    throw new Error(`${model.type} 的菜单或快捷键指向不存在的命令 ${unknownCommand.command}`);
  }
}

const PLATFORMS: readonly KeyboardPlatform[] = ['mac', 'other'];

/**
 * 检查组件或弹层声明的快捷键：id 不重复、命令都在、键的写法对；同一个键在哪个系统上都不能声明两次
 * （`Mod+K` 和 `Meta+K` 在 Mac 上是同一个键）。组件和弹层都用它。
 * @throws 有一条不合时
 */
export function assertShortcutContributions<State, Specs extends CommandSpecs>(
  shortcuts: readonly ShortcutContribution<Specs>[],
  model: ModelDefinition<State, Specs>,
): void {
  assertCommandsExist(shortcuts, model);
  assertUnique(
    shortcuts.map((shortcut) => shortcut.id),
    `${model.type} 的快捷键 id`,
  );
  const keys = shortcuts.flatMap((shortcut) => shortcut.keys);
  PLATFORMS.forEach((platform) =>
    assertUnique(
      keys.map((key) => resolveShortcut(key, platform)),
      `${model.type} 的快捷键`,
    ),
  );
}

function assertUnique(values: readonly string[], usage: string): void {
  const duplicate = values.find((value, index) => values.indexOf(value) !== index);
  if (duplicate !== undefined) {
    throw new Error(`${usage}重复了：${duplicate}`);
  }
}
