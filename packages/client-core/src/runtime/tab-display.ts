import type { ComponentDefinition, DisplayText } from '@openatelier/sdk';

/** 页签条上显示的东西。 */
export interface TabDisplay {
  readonly title: DisplayText;
  readonly icon: string;
  readonly isDirty: boolean;
}

/** {@link describeTab} 的参数。 */
export interface DescribeTabInput {
  /** 页签的组件；模型还没建好、建失败、组件没登记时是 `undefined`。 */
  readonly component: ComponentDefinition | undefined;
  readonly state: unknown;
  /** 组件给不出标题、图标时顶上的：指向这个组件的卡片类型的名字和图标。 */
  readonly fallback: { readonly title: DisplayText; readonly icon: string };
  /** 组件的回调出错时报告给谁（一般是记日志）。 */
  readonly onError: (callbackName: string, error: unknown) => void;
}

function readOr<Value>(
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

/**
 * 算出页签条上显示的标题、图标、未保存标记。组件的回调出错只影响这一项：
 * 标题、图标用 `fallback` 顶上；「有没有未保存的改动」算不出来就当作有，关闭时照样确认。
 */
export function describeTab(input: DescribeTabInput): TabDisplay {
  const { component, state, fallback, onError } = input;
  if (component === undefined) {
    return { ...fallback, isDirty: false };
  }
  const { tab } = component;
  return {
    title: readOr(
      () => tab.title(state),
      fallback.title,
      (error) => onError('tab.title', error),
    ),
    icon: readOr(
      () => tab.icon(state),
      fallback.icon,
      (error) => onError('tab.icon', error),
    ),
    isDirty: readOr(
      () => tab.isDirty(state),
      true,
      (error) => onError('tab.isDirty', error),
    ),
  };
}
