import { formatMessage } from '@openatelier/sdk';
import { useText, type ChatFallbackViewProps } from '@openatelier/ui';
import type { ReactNode } from 'react';
import { messages } from '../messages.ts';
import styles from './raw-chat-item.module.css';

// 常见的、给人看的字段：条目和请求里认得出的就先显示出来，其余都在原始数据里
const JSON_INDENT = 2;
const TEXT_FIELDS = ['title', 'text', 'message', 'description', 'command', 'name'] as const;

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null;
}

function readableLines(data: unknown): string[] {
  if (!isRecord(data)) {
    return [];
  }
  const fields = TEXT_FIELDS.map((field) => data[field]);
  return fields.filter((value): value is string => typeof value === 'string' && value !== '');
}

function statusOf(data: unknown): string | null {
  if (!isRecord(data)) {
    return null;
  }
  return typeof data.status === 'string' ? data.status : null;
}

/**
 * 兜底渲染器：没有渲染器认这一类、或者所有候选都不能用时，原样显示数据——种类、状态、认得出的文字，
 * 以及能展开的原始数据。归外壳，不是插件、不能替换，保证任何条目都有东西显示。
 */
export function RawChatItem(props: ChatFallbackViewProps): ReactNode {
  const { subject } = props;
  const text = useText(messages);
  const status = statusOf(subject.data);
  return (
    <div className={styles.raw}>
      <div className={styles.heading}>
        <span>{formatMessage(text.rawChatItem, { kind: subject.kind })}</span>
        {status === null ? null : <span className={styles.status}>{status}</span>}
      </div>
      {readableLines(subject.data).map((line, index) => (
        <p key={index} className={styles.line}>
          {line}
        </p>
      ))}
      <details>
        <summary className={styles.summary}>{text.rawChatData}</summary>
        <pre className={styles.data}>{JSON.stringify(subject.data, null, JSON_INDENT)}</pre>
      </details>
    </div>
  );
}
