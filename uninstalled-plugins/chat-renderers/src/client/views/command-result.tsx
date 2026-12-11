import { formatMessage } from '@openatelier/sdk';
import { joinClassNames, useText } from '@openatelier/ui';
import { useState, type ReactNode } from 'react';
import { messages, type MessageText as Text } from '../../../i18n/messages.ts';
import type { StackFrame, StackTrace } from '../models/stack-trace.ts';
import type { TestFailure, TestReport } from '../models/test-report.ts';
import styles from './command-result.module.css';
import { FileTag } from './content-tags.tsx';
import { Panel } from './panel.tsx';

const PLAIN_BUTTON = 'button';
const ALERT_ICON = 'triangle-alert';
const CHECK_ICON = 'check';
// 再多就看不出哪一格了，只写数字
const MAX_SQUARES = 200;

/** 「37 条过了，1 条没过」；跳过的写在最后。 */
export function testSummaryText(report: TestReport, text: Text): string {
  const counts = [
    { label: text.testsPassed, n: report.passed },
    { label: text.testsFailed, n: report.failed },
    { label: text.testsSkipped, n: report.skipped },
  ];
  return counts
    .filter(({ n }) => n > 0)
    .map(({ label, n }) => formatMessage(label, { n }))
    .join(text.listComma);
}

function fileOfLocation(location: string): { path: string; name: string; line: number } {
  const colon = location.lastIndexOf(':');
  const path = location.slice(0, colon);
  return {
    path,
    name: path.split(/[\\/]/u).at(-1) ?? path,
    line: Number(location.slice(colon + 1)),
  };
}

function FailureRow(props: { readonly failure: TestFailure }): ReactNode {
  const text = useText(messages);
  const { name, location, expected, received } = props.failure;
  return (
    <div className={styles.failure}>
      <div className={styles.failureName}>
        <span>{name}</span>
        {location === null ? null : <FileTag file={fileOfLocation(location)} />}
      </div>
      {expected === null && received === null ? null : (
        <dl className={styles.values}>
          <dt>{text.testExpected}</dt>
          <dd className={styles.expected}>{expected}</dd>
          <dt>{text.testReceived}</dt>
          <dd className={styles.received}>{received}</dd>
        </dl>
      )}
    </div>
  );
}

/** 测试结果：一格一条（没过的在最前），下面是每一条没过的：名字、位置、想要什么、实际是什么。 */
export function TestPanel(props: { readonly report: TestReport }): ReactNode {
  const text = useText(messages);
  const { report } = props;
  const total = report.passed + report.failed + report.skipped;
  const squares = [
    ...Array.from({ length: report.failed }, () => styles.failedSquare),
    ...Array.from({ length: report.passed }, () => styles.passedSquare),
    ...Array.from({ length: report.skipped }, () => undefined),
  ];
  const hasFailed = report.failed > 0;
  return (
    <Panel
      icon={hasFailed ? ALERT_ICON : CHECK_ICON}
      isBad={hasFailed}
      title={testSummaryText(report, text)}
      note={report.duration ?? undefined}
    >
      {total > MAX_SQUARES ? null : (
        <div className={styles.squares} aria-hidden>
          {squares.map((className, index) => (
            <i key={index} className={className} title={report.failures[index]?.name} />
          ))}
        </div>
      )}
      {report.failures.map((failure) => (
        <FailureRow key={failure.name} failure={failure} />
      ))}
    </Panel>
  );
}

function FrameRow(props: { readonly frame: StackFrame }): ReactNode {
  const text = useText(messages);
  const { name, path, line, isOwn } = props.frame;
  const file = { path, name: path.split(/[\\/]/u).at(-1) ?? path, line };
  return (
    <div className={joinClassNames(styles.frame, isOwn && styles.ownFrame)}>
      <span className={styles.frameName}>{name ?? text.anonymousFrame}</span>
      <FileTag file={file} />
    </div>
  );
}

/** 报错的调用栈：类型和那句话在最上面，自己代码的每一层标出来，依赖里的先折起来。 */
export function StackPanel(props: { readonly trace: StackTrace }): ReactNode {
  const text = useText(messages);
  const [isForeignShown, setForeignShown] = useState(false);
  const { type, message, frames } = props.trace;
  const own = frames.filter((frame) => frame.isOwn);
  const foreignCount = frames.length - own.length;
  const shown = isForeignShown ? frames : own;
  return (
    <Panel icon={ALERT_ICON} isBad title={type}>
      <div className={styles.errorMessage}>{message}</div>
      <div className={styles.frames}>
        {shown.map((frame, index) => (
          <FrameRow key={index} frame={frame} />
        ))}
        {foreignCount === 0 ? null : (
          <button
            type={PLAIN_BUTTON}
            className={styles.foreign}
            aria-expanded={isForeignShown}
            onClick={() => setForeignShown(!isForeignShown)}
          >
            {isForeignShown
              ? text.hideForeignFrames
              : formatMessage(text.foreignFrames, { n: foreignCount })}
          </button>
        )}
      </div>
    </Panel>
  );
}
