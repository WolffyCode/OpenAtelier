import type { PluginLogLine } from '@openatelier/protocol';
import { formatMessage, type ModelHandleOf } from '@openatelier/sdk';
import {
  joinClassNames,
  SettingsNotice,
  subtleScrollbar,
  useModelState,
  type ViewProps,
} from '@openatelier/ui';
import type { ReactNode } from 'react';
import type { pluginLogModelOf } from '../models/plugins.ts';
import { rowKey, usePluginText } from './plugin-text.ts';
import styles from './plugins-view.module.css';

type LogHandle = ModelHandleOf<ReturnType<typeof pluginLogModelOf>>;

const PLAIN_BUTTON = 'button';
const DANGER = 'danger';
const LEVEL_CLASSES: Readonly<Record<string, string | undefined>> = {
  error: styles.logError,
  warn: styles.logWarn,
};

function lineText(line: PluginLogLine): string {
  return `${line.at} ${line.level} ${line.text}`;
}

/** 一个插件的日志卡：host 日志里提到它的最近几行，错的红、警告黄；「刷新」再读一次（设置定稿第 4.4.9 节）。 */
export function PluginLogView(props: ViewProps<LogHandle>): ReactNode {
  const { model } = props;
  const { id, log, failure } = useModelState(model);
  const text = usePluginText();
  return (
    <div className={styles.body}>
      <div className={styles.row}>
        <h2 className={styles.headName}>{formatMessage(text.texts.logTitle, { name: id })}</h2>
        <span className={styles.spacer} />
        <button
          type={PLAIN_BUTTON}
          className={styles.button}
          onClick={() => void model.dispatch('refresh', {})}
        >
          {text.texts.refresh}
        </button>
        <button
          type={PLAIN_BUTTON}
          className={styles.button}
          disabled={log === null || log.lines.length === 0}
          onClick={() => void model.dispatch('copy', {})}
        >
          {text.texts.copyLog}
        </button>
      </div>
      {failure === null ? null : <SettingsNotice tone={DANGER} text={text.failure(failure)} />}
      {log === null ? <span className={styles.muted}>{text.texts.logLoading}</span> : null}
      {log !== null && log.lines.length === 0 ? (
        <span className={styles.muted}>{text.texts.logEmpty}</span>
      ) : null}
      {log?.isTruncated === true ? (
        <span className={styles.muted}>{text.texts.logTruncated}</span>
      ) : null}
      {log === null || log.lines.length === 0 ? null : (
        <pre
          className={joinClassNames(styles.log, subtleScrollbar)}
          aria-label={text.texts.logTitle}
        >
          {log.lines.map((line, index) => (
            <div key={rowKey(line.at, index)} className={LEVEL_CLASSES[line.level]}>
              {lineText(line)}
            </div>
          ))}
        </pre>
      )}
    </div>
  );
}
