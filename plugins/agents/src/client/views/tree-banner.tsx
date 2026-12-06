import { formatMessage } from '@openatelier/sdk';
import { useText } from '@openatelier/ui';
import { useEffect, useState, type ReactNode } from 'react';
import { treeMessages } from '../../../i18n/tree-messages.ts';
import type { TreeBackend } from '../models/tree-backend.ts';
import styles from './tree.module.css';

const SECOND_MS = 1000;
const STATUS_ROLE = 'status';
const ALERT_ROLE = 'alert';
const PLAIN_BUTTON = 'button';
const STARTING_TONE = 'starting';
const OFFLINE_TONE = 'offline';

/** 现在的时刻，每 `intervalMs` 毫秒更新一次；倒数、行尾的「N 分钟」靠它往前走。 */
export function useNow(intervalMs: number): number {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return nowMs;
}

function OfflineBanner(props: {
  readonly retryAt: number | null;
  readonly onRetry: () => void;
}): ReactNode {
  const text = useText(treeMessages);
  const nowMs = useNow(SECOND_MS);
  const label =
    props.retryAt === null
      ? text.offline
      : formatMessage(text.offlineRetryIn, {
          seconds: Math.max(0, Math.ceil((props.retryAt - nowMs) / SECOND_MS)),
        });
  return (
    <div className={styles.banner} role={ALERT_ROLE} data-tone={OFFLINE_TONE}>
      <span className={styles.bannerText}>{label}</span>
      <button type={PLAIN_BUTTON} className={styles.bannerAction} onClick={props.onRetry}>
        {text.retryNow}
      </button>
    </div>
  );
}

/** 顶上的后台状态条：还在启动时黄色一条；连不上时红色一条，带倒数和「立即重试」；连着时没有。 */
export function BackendBanner(props: {
  readonly backend: TreeBackend;
  readonly onRetry: () => void;
}): ReactNode {
  const { backend } = props;
  const text = useText(treeMessages);
  if (backend.phase === 'online') {
    return null;
  }
  if (backend.phase === 'offline') {
    return <OfflineBanner retryAt={backend.retryAt} onRetry={props.onRetry} />;
  }
  return (
    <div className={styles.banner} role={STATUS_ROLE} data-tone={STARTING_TONE}>
      <span className={styles.bannerText}>{text.starting}</span>
    </div>
  );
}

/** 「没能添加这个目录」的提示：写明原因，点「知道了」关掉。 */
export function AddProjectNotice(props: {
  readonly reason: string;
  readonly onDismiss: () => void;
}): ReactNode {
  const text = useText(treeMessages);
  return (
    <div className={styles.notice} role={ALERT_ROLE}>
      <span className={styles.bannerText}>
        {formatMessage(text.addProjectFailed, { reason: props.reason })}
      </span>
      <button type={PLAIN_BUTTON} className={styles.bannerAction} onClick={props.onDismiss}>
        {text.dismiss}
      </button>
    </div>
  );
}
