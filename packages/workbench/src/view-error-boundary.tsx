import { Component, type ErrorInfo, type ReactNode } from 'react';

interface BoundaryProps {
  readonly onError: (error: unknown, info: ErrorInfo) => void;
  readonly renderFallback: () => ReactNode;
  readonly children: ReactNode;
}

/**
 * 插件视图的错误边界：视图渲染出错只影响它自己（一个页签、一个弹层），外壳照常。React 只有类组件能当错误边界。
 */
export class ViewErrorBoundary extends Component<BoundaryProps, { readonly hasError: boolean }> {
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
