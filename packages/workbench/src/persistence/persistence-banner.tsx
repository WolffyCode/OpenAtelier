import { type PixelRect, avoidContract, notificationsContract } from '@openatelier/sdk';
import type { PersistenceStatus, ReadOnlyReason } from '@openatelier/client-core';
import { Button, type ButtonVariant, Icon, useText, useAvoid } from '@openatelier/ui';
import type { ReactNode } from 'react';
import { messages } from '../messages.ts';
import { usePersistenceStatus } from '../runtime-hooks.ts';
import { useWorkbench } from '../workbench-context.ts';
import styles from './persistence-banner.module.css';
import { useShellService } from '../shell-service.ts';

const ALERT_ROLE = 'alert';
const STATUS_ROLE = 'status';
const PRIMARY_VARIANT: ButtonVariant = 'primary';
const ICON_SIZE = 14;
const WARNING_ICON = 'alert';
const INFO_ICON = 'info';

type BannerText = keyof ReturnType<typeof messages.pick>;

/** 顶上那条提示：说什么、带哪个按钮。 */
interface Banner {
  readonly text: BannerText;
  readonly action: 'edit-here' | 'reload' | null;
  readonly isWarning: boolean;
}

const READ_ONLY_BANNERS: Readonly<Record<ReadOnlyReason, Banner>> = {
  'other-tab': { text: 'readOnlyOtherTab', action: 'edit-here', isWarning: false },
  'upgrade-blocked': { text: 'readOnlyUpgradeBlocked', action: 'reload', isWarning: true },
  'upgraded-elsewhere': { text: 'readOnlyUpgradedElsewhere', action: 'reload', isWarning: true },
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

// 提示条在窗口顶边正中占的那一块（离顶 8、最宽约 480、高约 40）：浮岛停在上边正中碰到它，就挪到浮岛下面
const TOP_BAND_HEIGHT = 56;
const TOP_BAND_HALF_WIDTH = 240;
const BELOW_ISLAND_GAP = 8;
const HALF = 2;

/** 浮岛停在上边正中时提示条往下让开（设计第 10.5 节第 17 条）：返回提示条的上边；不用让时是 `undefined`，照 CSS 的离顶 8。 */
function topBelowIsland(island: PixelRect | null): number | undefined {
  if (island === null) {
    return undefined;
  }
  const center = window.innerWidth / HALF;
  const isInTopBand = island.y < TOP_BAND_HEIGHT;
  const isAcrossCenter =
    island.x < center + TOP_BAND_HALF_WIDTH &&
    island.x + island.width > center - TOP_BAND_HALF_WIDTH;
  return isInTopBand && isAcrossCenter ? island.y + island.height + BELOW_ISLAND_GAP : undefined;
}

/**
 * 存储的提示条，浮在窗口顶上：只读时说为什么（另一个标签页在编辑时带「在这里编辑」），
 * 写不进去时说「改动没能保存」并引导刷新。能正常编辑时不显示。
 */
export function PersistenceBanner(): ReactNode {
  const { runtime } = useWorkbench();
  const text = useText(messages);
  const { reportFailure } = useShellService(notificationsContract);
  const banner = bannerOf(usePersistenceStatus());
  const avoid = useShellService(avoidContract);
  const top = useAvoid(avoid, (area) => topBelowIsland(area.box));
  if (banner === null) {
    return null;
  }
  return (
    <div
      className={styles.banner}
      role={banner.isWarning ? ALERT_ROLE : STATUS_ROLE}
      data-warning={banner.isWarning}
      style={top === undefined ? undefined : { top }}
    >
      <Icon name={banner.isWarning ? WARNING_ICON : INFO_ICON} size={ICON_SIZE} />
      <span className={styles.text}>{text[banner.text]}</span>
      {banner.action === 'edit-here' ? (
        <Button
          variant={PRIMARY_VARIANT}
          onClick={() => void runtime.storage.takeOver().catch(reportFailure)}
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
