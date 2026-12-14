import type { HostConnectionState } from '@openatelier/sdk';
import type { ReactNode } from 'react';
import styles from './settings.module.css';

// 还没连上过（没有状态）当作正在连
const NOT_YET: HostConnectionState = 'connecting';

/**
 * 主机的状态点（需求 0300，设置稿第 4.6.3 节）：已连接绿、正在连接蓝、连不上红、版本对不上黄。左栏主机那一行、目录条右头的
 * 「跟主机走」都画它。
 */
export function HostDot(props: { readonly state: HostConnectionState | undefined }): ReactNode {
  return <span className={styles.hostDot} data-state={props.state ?? NOT_YET} />;
}
