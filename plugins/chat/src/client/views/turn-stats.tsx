import type { AgentMetric } from '@openatelier/sdk';
import { Icon, useText } from '@openatelier/ui';
import { useState, type ReactNode } from 'react';
import { chatMessages } from '../../../i18n/chat-messages.ts';
import { ChatPopover } from './chat-popover.tsx';
import chatStyles from './chat.module.css';
import { MetricList } from './metric-list.tsx';
import styles from './turn-tools.module.css';

const PLAIN_BUTTON = 'button';
const STATS_ICON = 'chart-line';
const ICON_SIZE = 13;

/** 一轮末尾的「统计」：点开是引擎给的这一轮的用时、步数、Token、花费。 */
export function TurnStats(props: { readonly metrics: readonly AgentMetric[] }): ReactNode {
  const text = useText(chatMessages);
  const [isOpen, setOpen] = useState(false);
  if (props.metrics.length === 0) {
    return null;
  }
  return (
    <div className={styles.anchor}>
      <button
        type={PLAIN_BUTTON}
        className={chatStyles.footerButton}
        aria-expanded={isOpen}
        onClick={() => setOpen(!isOpen)}
      >
        <Icon name={STATS_ICON} size={ICON_SIZE} />
        {text.turnStats}
      </button>
      <ChatPopover isOpen={isOpen} onClose={() => setOpen(false)} label={text.turnStats}>
        <div className={styles.panel}>
          <MetricList metrics={props.metrics} />
        </div>
      </ChatPopover>
    </div>
  );
}
