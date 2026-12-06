import type { AgentMetric } from '@openatelier/sdk';
import { joinClassNames, useText } from '@openatelier/ui';
import type { ReactNode } from 'react';
import { chatMessages, type ChatText } from '../../../i18n/chat-messages.ts';
import styles from './turn-tools.module.css';

// 引擎给的名字是英文的显示字；认得的换成界面的语言，不认得的照原文
const LABELS: Readonly<Record<string, keyof ChatText>> = {
  Model: 'metricModel',
  Elapsed: 'metricElapsed',
  'Model time': 'metricModelTime',
  TTFT: 'metricTtft',
  Steps: 'metricSteps',
  Tokens: 'metricTokens',
  Cache: 'metricCache',
  'Cache (last turn)': 'metricCacheLastTurn',
  Cost: 'metricCost',
};
const TONES = {
  default: undefined,
  ok: styles.ok,
  warning: styles.warning,
  danger: styles.danger,
} as const;

/** 一组统计：左边名字，右边数值。 */
export function MetricList(props: { readonly metrics: readonly AgentMetric[] }): ReactNode {
  const text = useText(chatMessages);
  return (
    <dl className={styles.metrics}>
      {props.metrics.map((metric) => {
        const label = LABELS[metric.label];
        return (
          <div key={metric.label}>
            <dt>{label === undefined ? metric.label : text[label]}</dt>
            <dd className={joinClassNames(TONES[metric.tone ?? 'default'])}>{metric.value}</dd>
          </div>
        );
      })}
    </dl>
  );
}
