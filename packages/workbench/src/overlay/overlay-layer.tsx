import type { ReactNode } from 'react';
import { ConfirmDialog } from './confirm-dialog.tsx';
import { ContextMenu } from './context-menu.tsx';
import styles from './overlay.module.css';
import { PluginOverlay } from './plugin-overlay.tsx';
import { Toasts } from './toasts.tsx';

/** 浮在整个工作台上面的一层：插件弹层、菜单、确认框、提示。 */
export function OverlayLayer(props: { readonly children?: ReactNode }): ReactNode {
  return (
    <div className={styles.layer}>
      {props.children}
      <PluginOverlay />
      <ContextMenu />
      <ConfirmDialog />
      <Toasts />
    </div>
  );
}
