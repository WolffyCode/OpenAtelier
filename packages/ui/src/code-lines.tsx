import { memo, useMemo, type ReactNode } from 'react';
import styles from './code.module.css';
import { joinClassNames } from './controls.tsx';
import { codeLinesOf, useParser, type CodeLine } from './highlight.ts';
import { subtleScrollbar } from './scrollbar.ts';

/** 一行代码的文字，一段一个颜色。 */
export function CodeLineText(props: { readonly line: CodeLine }): ReactNode {
  return (
    <span className={styles.content}>
      {props.line.map((token, index) => (
        <span key={index} className={token.className}>
          {token.text}
        </span>
      ))}
    </span>
  );
}

/**
 * 只读的代码：按语言上色，长了自己滚。给了 `firstLine` 就在左边写行号，从它数起；行号选不中，复制出来只有代码。
 * `language` 是语言名或者扩展名，`null` 不上色。
 */
export const CodeLines = memo(function CodeLines(props: {
  readonly code: string;
  readonly language: string | null;
  readonly firstLine?: number;
  readonly className?: string;
}): ReactNode {
  const { code, language, firstLine, className } = props;
  const parser = useParser(language);
  const lines = useMemo(() => codeLinesOf(code.replace(/\n$/u, ''), parser), [code, parser]);
  const hasNumbers = firstLine !== undefined;
  return (
    <pre
      className={joinClassNames(
        styles.lines,
        subtleScrollbar,
        !hasNumbers && styles.plain,
        className,
      )}
    >
      <div className={styles.inner}>
        {lines.map((line, index) => (
          <div key={index} className={styles.line}>
            {hasNumbers ? <span className={styles.lineNumber}>{firstLine + index}</span> : null}
            <CodeLineText line={line} />
          </div>
        ))}
      </div>
    </pre>
  );
});
