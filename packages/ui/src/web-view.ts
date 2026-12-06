import type { ModelHandle, PlatformCapabilities, ViewSlot } from '@openatelier/sdk';
import type { ReactNode } from 'react';
import type { ThemeTokens } from './theme.ts';

/**
 * 卡片内容区的大小：像素，以及占几列几行。插件弹层里的视图拿到的是弹层框的像素大小，`cols`、`rows` 为 0：
 * 弹层不在画布的格子上，别拿它当格子数去算。
 */
export interface ContentSize {
  readonly width: number;
  readonly height: number;
  readonly cols: number;
  readonly rows: number;
}

/** 外壳交给视图的东西。视图只读模型的状态、只调模型的命令，不持有业务状态。 */
export interface ViewProps<Handle extends ModelHandle = ModelHandle> {
  readonly model: Handle;
  readonly size: ContentSize;
  /** 这张卡是不是当前焦点。 */
  readonly isFocused: boolean;
  /** 这个页签是不是卡里的当前页签。 */
  readonly isActive: boolean;
  /** 当前是不是只读：只读时把输入框禁掉，改动类命令框架也会拒掉。 */
  readonly isReadOnly: boolean;
  readonly theme: ThemeTokens;
  readonly platform: PlatformCapabilities;
}

// 用方法签名取函数类型：参数按双向协变检查，具体模型的视图才能放进统一的表里
type ViewComponent<Handle extends ModelHandle> = {
  render(props: ViewProps<Handle>): ReactNode;
}['render'];

const componentsBySlot = new WeakMap<ViewSlot, ViewComponent<ModelHandle>>();

/** 把一个 React 函数组件包成浏览器和桌面用的视图槽，放进组件的 `views.web`。 */
export function webView<Handle extends ModelHandle>(component: ViewComponent<Handle>): ViewSlot {
  const slot: ViewSlot = { platform: 'web' };
  componentsBySlot.set(slot, component);
  return slot;
}

/** 取出视图槽里的 React 组件；不是 `webView()` 产出的视图槽返回 `undefined`。 */
export function webViewComponentOf(slot: ViewSlot): ViewComponent<ModelHandle> | undefined {
  return componentsBySlot.get(slot);
}
