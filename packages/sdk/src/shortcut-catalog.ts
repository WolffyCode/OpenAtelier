import type { DisplayText } from './messages.ts';
import type { ShortcutLayer } from './shortcut.ts';

/** 快捷键清单里的一条：完整 id、显示名、默认键、在哪一层生效。生效的键用 `effectiveKeys` 按覆盖表算。 */
export interface CatalogedShortcut {
  readonly id: string;
  readonly title: DisplayText;
  readonly keys: readonly string[];
  /** 外壳的是它声明的层（全局、卡），组件的是内容层，弹层的是弹层层。 */
  readonly layer: ShortcutLayer;
}

/** 同一处声明的快捷键：外壳、一个组件、或者一个弹层。 */
export interface ShortcutGroup {
  /** 所属：外壳是 `shell`，组件、弹层是它们的类型 id。 */
  readonly owner: string;
  readonly title: DisplayText;
  /** 什么时候有效：外壳的在哪都有效，组件的在它有焦点时，弹层的在它开着时。 */
  readonly source: 'shell' | 'component' | 'overlay';
  readonly shortcuts: readonly CatalogedShortcut[];
}

/** 快捷键清单 `ctx.shortcuts`（需求 0048）：现在能用的全部快捷键，都从声明来，不另存一份。 */
export interface ShortcutCatalog {
  /** 外壳排第一，其余按所属的 id 排；没声明快捷键的组件、弹层不在里面。 */
  list(): readonly ShortcutGroup[];
  /** 装上、卸掉了组件或弹层就调 `listener`；返回取消订阅的函数。 */
  subscribe(listener: () => void): () => void;
}

declare module 'cordis' {
  interface Context {
    shortcuts: ShortcutCatalog;
  }
}
