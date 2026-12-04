import type { WorkbenchRuntime } from '@openatelier/client-core';
import type { Locale, PlatformCapabilities } from '@openatelier/sdk';
import { LocaleProvider } from '@openatelier/ui';
import { useMemo, type ReactNode } from 'react';
import { ActiveCanvas } from './canvas/active-canvas.tsx';
import { OpenFeedback } from './links/open-feedback.tsx';
import { OverlayLayer } from './overlay/overlay-layer.tsx';
import { PersistenceBanner } from './persistence/persistence-banner.tsx';
import { Rail } from './rail/rail.tsx';
import { createUiStore, UiStoreContext } from './ui-store.ts';
import { WorkbenchContext } from './workbench-context.ts';
import styles from './workbench.module.css';

/** {@link Workbench} 的参数。 */
export interface WorkbenchProps {
  readonly runtime: WorkbenchRuntime;
  readonly locale: Locale;
  readonly platform: PlatformCapabilities;
}

/** Mac 客户端有红绿灯，要在顶上留一条；浏览器页面没有。 */
const WINDOW_CONTROLS = 'windowControls';

/** 整个工作台：左边一列图标栏，右边是当前画布；存储只读或写不进去时顶上一条提示。 */
export function Workbench(props: WorkbenchProps): ReactNode {
  const { runtime, locale, platform } = props;
  const uiStore = useMemo(() => createUiStore(), []);
  const services = useMemo(() => ({ runtime, platform }), [runtime, platform]);
  const hasTitlebar = platform.has(WINDOW_CONTROLS);
  return (
    <LocaleProvider locale={locale}>
      <WorkbenchContext value={services}>
        <UiStoreContext value={uiStore}>
          <div className={styles.window} data-has-titlebar={hasTitlebar}>
            {hasTitlebar ? <div className={styles.titlebar} /> : null}
            <Rail className={styles.rail} />
            <ActiveCanvas className={styles.canvasArea} />
            <PersistenceBanner />
            <OverlayLayer />
            <OpenFeedback />
          </div>
        </UiStoreContext>
      </WorkbenchContext>
    </LocaleProvider>
  );
}
