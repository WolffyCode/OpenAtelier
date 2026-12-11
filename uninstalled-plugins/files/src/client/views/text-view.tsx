// 看文件：先只把文本照原样显示，等宽字、不折行、不上色、没有行号；只画看得见的行，10 万行也跟手（需求 0074）
import { formatMessage, FS_READ_MAX_BYTES, type ModelHandleOf } from '@openatelier/sdk';
import {
  Button,
  joinClassNames,
  subtleScrollbar,
  useModelState,
  useScrollViewport,
  useText,
  type ViewProps,
} from '@openatelier/ui';
import { useMemo, useRef, type ReactNode } from 'react';
import { messages } from '../../../i18n/messages.ts';
import type { TextFileModel, TextFileState } from '../models/text-file.ts';
import { fileFailureText } from './failure-text.ts';
import styles from './files.module.css';

/** 看文件的模型句柄。 */
type TextFileHandle = ModelHandleOf<TextFileModel>;

const LINE_HEIGHT = 18;
const TEXT_SCROLLER_TEST_ID = 'text-scroller';
const OVERSCAN_LINES = 20;
const LINE_BREAK = /\r?\n/u;
const BYTES_PER_MEGABYTE = 1_048_576;
const MEGABYTE_UNIT = ' MB';

function longestLength(lines: readonly string[]): number {
  let longest = 0;
  for (const line of lines) {
    longest = Math.max(longest, line.length);
  }
  return longest;
}

function TextLines(props: { readonly text: string }): ReactNode {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const lineWindow = useScrollViewport(scrollerRef);
  const lines = useMemo(() => props.text.split(LINE_BREAK), [props.text]);
  const width = useMemo(() => longestLength(lines), [lines]);
  const first = Math.max(0, Math.floor(lineWindow.scrollTop / LINE_HEIGHT) - OVERSCAN_LINES);
  const end = Math.min(
    lines.length,
    Math.ceil((lineWindow.scrollTop + lineWindow.height) / LINE_HEIGHT) + OVERSCAN_LINES,
  );
  const shown = Array.from(
    { length: Math.max(0, end - first) },
    (_unused, offset) => first + offset,
  );
  return (
    <div
      ref={scrollerRef}
      data-testid={TEXT_SCROLLER_TEST_ID}
      className={joinClassNames(styles.textScroller, subtleScrollbar)}
    >
      <div
        className={styles.textCanvas}
        style={{ height: lines.length * LINE_HEIGHT, width: `${String(width)}ch` }}
      >
        {shown.map((index) => (
          <div key={index} className={styles.textLine} style={{ top: index * LINE_HEIGHT }}>
            {lines[index]}
          </div>
        ))}
      </div>
    </div>
  );
}

function megabytes(bytes: number): string {
  return String(Math.round(bytes / BYTES_PER_MEGABYTE)) + MEGABYTE_UNIT;
}

function Placeholder(props: { readonly children: ReactNode }): ReactNode {
  return (
    <div className={styles.placeholder}>
      <div className={styles.placeholderHint}>{props.children}</div>
    </div>
  );
}

function FileBody(props: {
  readonly model: TextFileHandle;
  readonly state: TextFileState;
}): ReactNode {
  const { model, state } = props;
  const text = useText(messages);
  if (state.phase === 'loading') {
    return <Placeholder>{text.fileLoading}</Placeholder>;
  }
  if (state.phase === 'failed' || state.content === null) {
    return (
      <div className={styles.placeholder}>
        <div className={styles.placeholderHint}>
          {fileFailureText(state.failure ?? 'other', text)}
        </div>
        <Button onClick={() => void model.dispatch('reload', {})}>{text.retry}</Button>
      </div>
    );
  }
  if (state.content.kind === 'binary') {
    return <Placeholder>{text.fileBinary}</Placeholder>;
  }
  if (state.content.text === '') {
    return <Placeholder>{text.fileEmpty}</Placeholder>;
  }
  const truncated = formatMessage(text.fileTruncated, { size: megabytes(FS_READ_MAX_BYTES) });
  return (
    <>
      {state.content.isTruncated ? <div className={styles.textNotice}>{truncated}</div> : null}
      <TextLines text={state.content.text} />
    </>
  );
}

/** 看文件的卡的视图。 */
export function TextFileView(props: ViewProps<TextFileHandle>): ReactNode {
  const state = useModelState(props.model);
  return (
    <div className={styles.textFile}>
      <FileBody model={props.model} state={state} />
    </div>
  );
}
