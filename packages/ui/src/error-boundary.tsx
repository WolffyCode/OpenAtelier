import { Component, type ErrorInfo, type ReactNode } from 'react';

/** {@link RenderErrorBoundary} 的参数。 */
export interface RenderErrorBoundaryProps {
  /** 里面渲染出错时调一次。 */
  readonly onError: (error: unknown, info: ErrorInfo) => void;
  /** 出错以后画什么。 */
  readonly renderFallback: () => ReactNode;
  readonly children: ReactNode;
}

/**
 * 错误边界：里面渲染出错只影响这一块，换成 `renderFallback` 画的东西。要重试就换一个 `key` 重新挂上。
 * React 只有类组件能当错误边界。
 */
export class RenderErrorBoundary extends Component<
  RenderErrorBoundaryProps,
  { readonly hasError: boolean }
> {
  override state = { hasError: false };

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    this.props.onError(error, info);
  }

  override render(): ReactNode {
    if (this.state.hasError) {
      return this.props.renderFallback();
    }
    return this.props.children;
  }
}
