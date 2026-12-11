import { formatMessage, type Agent } from '@openatelier/sdk';
import { joinClassNames, useText } from '@openatelier/ui';
import { useState, type ReactNode } from 'react';
import { chatMessages } from '../../../i18n/chat-messages.ts';
import { contextUsageOf, tokenText } from '../models/context-usage.ts';
import { ChatPopover } from './chat-popover.tsx';
import { MetricList } from './metric-list.tsx';
import styles from './turn-tools.module.css';

const PLAIN_BUTTON = 'button';
const SIZE = 16;
const CENTER = 8;
const RADIUS = 6;
// 圆周当成 100 份，比例直接就是填到第几份
const WHOLE = 100;

/** 输入框那排的小圆圈：上下文用了多少，快满了变黄、马上满变红；点开看数目和整个对话的累计。 */
export function ContextRing(props: { readonly agent: Agent | null }): ReactNode {
  const text = useText(chatMessages);
  const [isOpen, setOpen] = useState(false);
  const usage = contextUsageOf(props.agent);
  if (usage === null) {
    return null;
  }
  const percent = Math.round(usage.share * WHOLE);
  const label = formatMessage(text.contextUsage, { percent });
  const amount = { used: tokenText(usage.used), max: tokenText(usage.max) };
  const sessionMetrics = props.agent?.sessionMetrics ?? [];
  const circle = { cx: CENTER, cy: CENTER, r: RADIUS, pathLength: WHOLE };
  return (
    <div className={styles.anchor}>
      <button
        type={PLAIN_BUTTON}
        className={joinClassNames(styles.ring, styles[usage.level])}
        title={label}
        aria-label={label}
        aria-expanded={isOpen}
        onClick={() => setOpen(!isOpen)}
      >
        <svg width={SIZE} height={SIZE} aria-hidden>
          <circle className={styles.ringTrack} {...circle} />
          <circle
            className={styles.ringFill}
            {...circle}
            strokeDasharray={[percent, WHOLE].join(' ')}
          />
        </svg>
      </button>
      <ChatPopover isOpen={isOpen} onClose={() => setOpen(false)} label={label}>
        <div className={styles.panel}>
          <div className={styles.panelTitle}>{label}</div>
          <div className={styles.panelNote}>{formatMessage(text.contextAmount, amount)}</div>
          {sessionMetrics.length === 0 ? null : (
            <>
              <div className={styles.panelSection}>{text.sessionTotal}</div>
              <MetricList metrics={sessionMetrics} />
            </>
          )}
        </div>
      </ChatPopover>
    </div>
  );
}
