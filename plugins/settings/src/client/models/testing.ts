import type { ShortcutCatalog, ShortcutGroup } from '@openatelier/sdk';

// 只给这个插件自己的模型测试用

/** 能换内容的快捷键清单：`change` 跟装上、卸掉插件一样。 */
export function fakeCatalog(initial: readonly ShortcutGroup[]) {
  let groups = initial;
  const listeners = new Set<() => void>();
  const catalog: ShortcutCatalog = {
    list: () => groups,
    // 设置的模型只读清单，不登记
    register: () => {
      throw new Error('设置的模型测试不登记全局快捷键');
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const change = (next: readonly ShortcutGroup[]): void => {
    groups = next;
    listeners.forEach((listener) => listener());
  };
  return { catalog, change, listenerCount: () => listeners.size };
}
