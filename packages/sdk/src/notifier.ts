/** 一组变化监听者：登记表、运行时这类自己没有模型的对象，用它通知界面重画。 */
export interface ChangeNotifier {
  /** 登记一个监听者；返回取消登记的函数。 */
  subscribe(listener: () => void): () => void;
  /** 通知所有监听者。 */
  notify(): void;
}

/** 建一组变化监听者。 */
export function createChangeNotifier(): ChangeNotifier {
  const listeners = new Set<() => void>();
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    notify() {
      listeners.forEach((listener) => listener());
    },
  };
}
