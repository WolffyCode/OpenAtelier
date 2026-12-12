import type { AppearanceService, ResolvedAppearance } from '@openatelier/sdk';
import { createContext, useContext, useSyncExternalStore, type ReactNode } from 'react';

const AppearanceContext = createContext<AppearanceService | null>(null);

/**
 * 把外观服务交给渲染器的视图：画成图片的 Mermaid 进不了页面的 CSS 变量，要按现在的主题自己取颜色。
 * 每个自带渲染器的视图外面都包着它（`renderers.tsx`）。
 */
export function AppearanceProvider(props: {
  readonly service: AppearanceService;
  readonly children: ReactNode;
}): ReactNode {
  return <AppearanceContext value={props.service}>{props.children}</AppearanceContext>;
}

/**
 * 现在的外观：换主题、字体、字号时跟着变。
 * @throws 视图外面没有包 {@link AppearanceProvider} 时
 */
export function useAppearance(): ResolvedAppearance {
  const service = useContext(AppearanceContext);
  const appearance = useSyncExternalStore(
    (listener) => service?.watch(listener) ?? (() => undefined),
    () => service?.current() ?? null,
  );
  if (appearance === null) {
    throw new Error('渲染器的视图外面没有包 AppearanceProvider，拿不到外观');
  }
  return appearance;
}
