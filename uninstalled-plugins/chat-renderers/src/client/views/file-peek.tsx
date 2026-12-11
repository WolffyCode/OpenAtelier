import {
  CodeLines,
  joinClassNames,
  languageOfPath,
  Markdown,
  subtleScrollbar,
  useText,
} from '@openatelier/ui';
import { formatMessage } from '@openatelier/sdk';
import { useState, type ReactNode } from 'react';
import { messages } from '../../../i18n/messages.ts';
import styles from './content.module.css';
import { PanelButton } from './panel.tsx';

// 超过这么多行先露一段
const PEEK_LINES = 12;
const PROSE_LANGUAGES: ReadonlySet<string> = new Set(['md', 'mdx']);

// 底下一行：左边展开、收起，右边在排好版的和源码之间换；都用不上就没有这一行
function PeekFoot(props: {
  readonly lineCount: number;
  readonly isFull: boolean;
  readonly onFullChange: (isFull: boolean) => void;
  /** 能换着看时现在看的是不是源码；不是 Markdown 为 `null`。 */
  readonly isSource: boolean | null;
  readonly onSourceChange: (isSource: boolean) => void;
}): ReactNode {
  const text = useText(messages);
  const { lineCount, isFull, isSource } = props;
  const isLong = lineCount > PEEK_LINES;
  if (!isLong && isSource === null) {
    return null;
  }
  const foldLabel = isFull ? text.showLess : formatMessage(text.showAllLines, { n: lineCount });
  return (
    <div className={styles.peekFoot}>
      {isLong ? (
        <PanelButton label={foldLabel} onClick={() => props.onFullChange(!isFull)} />
      ) : (
        <span />
      )}
      {isSource === null ? null : (
        <PanelButton
          label={isSource ? text.viewProse : text.viewSource}
          onClick={() => props.onSourceChange(!isSource)}
        />
      )}
    </div>
  );
}

/**
 * 一个文件的内容：代码带行号、按扩展名上色，Markdown 给排好版的、能切到源码。长的先露一段，点「展开」看全部。
 */
export function FilePeek(props: {
  readonly path: string;
  readonly content: string;
  /** 第一行在文件里是第几行。 */
  readonly firstLine: number;
}): ReactNode {
  const [isFull, setFull] = useState(false);
  const [isSource, setSource] = useState(false);
  const language = languageOfPath(props.path);
  const isProse = PROSE_LANGUAGES.has(language.toLowerCase());
  const lines = props.content.replace(/\n$/u, '').split('\n');
  const isFolded = lines.length > PEEK_LINES && !isFull;
  return (
    <div className={styles.peek}>
      {isProse && !isSource ? (
        <div
          className={joinClassNames(styles.prose, subtleScrollbar, isFolded && styles.proseFolded)}
        >
          <Markdown text={props.content} />
        </div>
      ) : (
        <CodeLines
          code={(isFolded ? lines.slice(0, PEEK_LINES) : lines).join('\n')}
          language={language}
          firstLine={props.firstLine}
          className={styles.peekBody ?? ''}
        />
      )}
      <PeekFoot
        lineCount={lines.length}
        isFull={isFull}
        onFullChange={setFull}
        isSource={isProse ? isSource : null}
        onSourceChange={setSource}
      />
    </div>
  );
}
