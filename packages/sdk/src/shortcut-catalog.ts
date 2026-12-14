import type { AppMenuItem, DisplayText } from '@openatelier/protocol';
import type { ShortcutLayer } from './shortcut.ts';

/** 快捷键清单里的一条：完整 id、显示名、默认键、在哪一层生效。生效的键用 `effectiveKeys` 按覆盖表算。 */
export interface CatalogedShortcut {
  readonly id: string;
  readonly title: DisplayText;
  readonly keys: readonly string[];
  /** 外壳的是它声明的层（全局、卡），组件的是内容层。 */
  readonly layer: ShortcutLayer;
  /** 插件清单里写的默认键跟已经占着的撞了：这条没占键（需求 0264）。 */
  readonly isUnbound?: true;
  /** 这条的键要从 Mac 应用菜单的哪一项手里截下来（需求 0281）；不写是不截。 */
  readonly appMenu?: AppMenuItem;
  /** 整窗面板（设置）盖着时不做事（画布的命令，登记时标的 `isCoverable`）；不写是照样做（需求 0292，查冲突用）。 */
  readonly isCoverable?: true;
  /** 窗口在页面之前截下它的键（外壳命令声明里的 `isCaughtByWindow`，需求 0299）；不写是不截。 */
  readonly isCaughtByWindow?: true;
}

/**
 * 插件登记的全局快捷键（需求 0089）：在画布上，焦点在哪都能按，跟外壳的键一样排在最外层，焦点所在页签的组件声明了
 * 同一个键时归组件。开着菜单、确认框、拖动中、设置开着时不调 `run`。列在外壳那一组里，跟外壳的键一起查冲突，
 * 用户能在设置里改键。
 */
export interface GlobalShortcut {
  /** 类型 id 的写法（`openatelier.files/quick-open`）；完整 id 是 `shell:<id>`，用户改的键按完整 id 存。 */
  readonly id: string;
  readonly title: DisplayText;
  /** 默认键，写法跟组件的快捷键一样（`Mod+P`）。 */
  readonly keys: readonly string[];
  /** 按下时调。抛错或返回的 Promise 失败时外壳只记日志，要提示用户自己提示。 */
  run(): void | Promise<void>;
}

/** 同一处声明的快捷键：外壳（连同插件登记的全局快捷键），或者一个组件。 */
export interface ShortcutGroup {
  /** 所属：外壳是 `shell`，组件是它的类型 id。 */
  readonly owner: string;
  readonly title: DisplayText;
  /** 什么时候有效：外壳的在哪都有效，组件的在它有焦点时。 */
  readonly source: 'shell' | 'component';
  readonly shortcuts: readonly CatalogedShortcut[];
}

/** 快捷键清单 `ctx.shortcuts`（需求 0048）：现在能用的全部快捷键，都从声明来，不另存一份。 */
export interface ShortcutCatalog {
  /** 外壳排第一（插件登记的全局快捷键按登记先后排在外壳自己的后面），其余按所属的 id 排；没声明快捷键的组件不在里面。 */
  list(): readonly ShortcutGroup[];
  /**
   * 登记一条全局快捷键；返回撤掉登记的函数。登记是调用方 fiber 上的副作用，插件卸掉时自动撤掉。
   * @throws id 不是类型 id 的写法、登记过了，键写法不对，默认键跟外壳的或已登记的全局快捷键撞了时
   */
  register(shortcut: GlobalShortcut): () => Promise<void>;
  /** 装上、卸掉了组件就调 `listener`；返回取消订阅的函数。 */
  subscribe(listener: () => void): () => void;
}

declare module 'cordis' {
  interface Context {
    shortcuts: ShortcutCatalog;
  }
}
