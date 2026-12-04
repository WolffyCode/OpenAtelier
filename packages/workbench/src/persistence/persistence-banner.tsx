import type { PersistenceStatus, ReadOnlyReason } from '@openatelier/client-core';
import { Button, Icon, useText, type ButtonVariant } from '@openatelier/ui';
import type { ReactNode } from 'react';
import { useReportFailure } from '../command-feedback.ts';
import { messages } from '../messages.ts';
import { usePersistenceStatus } from '../runtime-hooks.ts';
import { useWorkbench } from '../workbench-context.ts';
import styles from './persistence-banner.module.css';

const ALERT_ROLE = 'alert';
const STATUS_ROLE = 'status';
const PRIMARY_VARIANT: ButtonVariant = 'primary';
const ICON_SIZE = 14;
const WARNING_ICON = 'triangle-alert';
const INFO_ICON = 'circle-alert';

type BannerText = keyof ReturnType<typeof messages.pick>;

/** 顶上那条提示：说什么、带哪个按钮。 */
interface Banner {
  readonly text: BannerText;
  readonly action: 'edit-here' | 'reload' | null;
  readonly isWarning: boolean;
}

const READ_ONLY_BANNERS: Readonly<Record<ReadOnlyReason, Banner>> = {
  'other-tab': { text: 'readOnlyOtherTab', action: 'edit-here', isWarning: false },
  'newer-data': { text: 'readOnlyNewerData', action: null, isWarning: true },
  'upgrade-blocked': { text: 'readOnlyUpgradeBlocked', action: 'reload', isWarning: true },
  'upgraded-elsewhere': { text: 'readOnlyUpgradedElsewhere', action: 'reload', isWarning: true },
  'upgrade-failed': { text: 'readOnlyUpgradeFailed', action: null, isWarning: true },
  unavailable: { text: 'readOnlyUnavailable', action: null, isWarning: true },
};

function bannerOf(status: PersistenceStatus): Banner | null {
  if (status.mode === 'read-only') {
    return READ_ONLY_BANNERS[status.reason];
  }
  if (status.problem === null) {
    return null;
  }
  const text = status.problem === 'quota' ? 'saveQuota' : 'saveFailed';
  return { text, action: 'reload', isWarning: true };
}

/**
 * 存储的提示条，浮在窗口顶上：只读时说为什么（另一个标签页在编辑时带「在这里编辑」），
 * 写不进去时说「改动没能保存」并引导刷新。能正常编辑时不显示。
 */
export function PersistenceBanner(): ReactNode {
  const { runtime } = useWorkbench();
  const text = useText(messages);
  const reportFailure = useReportFailure();
  const banner = bannerOf(usePersistenceStatus());
  if (banner === null) {
    return null;
  }
  return (
    <div
      className={styles.banner}
      role={banner.isWarning ? ALERT_ROLE : STATUS_ROLE}
      data-warning={banner.isWarning}
    >
      <Icon name={banner.isWarning ? WARNING_ICON : INFO_ICON} size={ICON_SIZE} />
      <span className={styles.text}>{text[banner.text]}</span>
      {banner.action === 'edit-here' ? (
        <Button
          variant={PRIMARY_VARIANT}
          onClick={() => void runtime.persistence.takeOver().catch(reportFailure)}
        >
          {text.editHere}
        </Button>
      ) : null}
      {banner.action === 'reload' ? (
        <Button onClick={() => window.location.reload()}>{text.reloadPage}</Button>
      ) : null}
    </div>
  );
}
