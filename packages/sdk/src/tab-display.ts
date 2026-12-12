import type { ComponentDefinition } from './component.ts';
import { readOr } from './component-callback.ts';
import type { DisplayText } from '@openatelier/protocol';

/** 页签条上显示的东西。 */
export interface TabDisplay {
  /** 显示的名字：用户起的别名，没有就是 {@link TabDisplay.originalTitle}。 */
  readonly title: DisplayText;
  /** 不看别名的名字：组件给的标题，给不出来时是 `fallback` 的（需求 0151）。 */
  readonly originalTitle: DisplayText;
  /** 用户给这个页签起的名字；没改过名是 `null`。 */
  readonly alias: string | null;
  readonly icon: string;
  readonly isDirty: boolean;
}

// 同一个页签的同一个回调出错只记一次：页签条、设置卡每次重画都会再算一遍
const reportedCallbackFailures = new Set<string>();

/** 交给 {@link describeTab} 的 `onError`：组件的页签回调出错时记一条「页签 … 的 … 出错了」，同一个页签的同一个回调只记一次。 */
export function tabCallbackReporter(
  tabId: string,
  report: (message: string, error: unknown) => void,
): (callbackName: string, error: unknown) => void {
  return (callbackName, error) => {
    const key = `${tabId}:${callbackName}`;
    if (reportedCallbackFailures.has(key)) {
      return;
    }
    reportedCallbackFailures.add(key);
    report(`页签 ${tabId} 的 ${callbackName} 出错了`, error);
  };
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
  /** 用户给这个页签起的名字（需求 0151）；没改过名不给。 */
  readonly alias?: string | undefined;
}

/**
 * 算出页签条上显示的标题、图标、未保存标记。显示的名字别名优先，其次组件给的标题，再其次 `fallback`（需求 0151）。
 * 组件的回调出错只影响这一项：标题、图标用 `fallback` 顶上；「有没有未保存的改动」算不出来就当作有，关闭时照样确认。
 */
export function describeTab(input: DescribeTabInput): TabDisplay {
  const { component, state, fallback, onError } = input;
  const alias = input.alias ?? null;
  if (component === undefined) {
    return {
      title: alias ?? fallback.title,
      originalTitle: fallback.title,
      alias,
      icon: fallback.icon,
      isDirty: false,
    };
  }
  const { tab } = component;
  const originalTitle = readOr(
    () => tab.title(state),
    fallback.title,
    (error) => onError('tab.title', error),
  );
  return {
    title: alias ?? originalTitle,
    originalTitle,
    alias,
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
