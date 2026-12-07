/**
 * 调组件作者写的一个回调：出错时报告给 `onError`，用 `fallbackValue` 顶上。组件的回调出错只影响用到它的那一处
 * （设计「错误隔离」），页签条、页签菜单都这样调。
 */
export function readOr<Value>(
  read: () => Value,
  fallbackValue: Value,
  onError: (error: unknown) => void,
): Value {
  try {
    return read();
  } catch (error) {
    onError(error);
    return fallbackValue;
  }
}
