import { memo, useState, type ComponentProps, type MouseEvent, type ReactNode } from 'react';
import ReactMarkdown, { type ExtraProps } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { joinClassNames } from './controls.tsx';
import { useText } from './i18n.tsx';
import styles from './markdown.module.css';
import { messages } from './messages.ts';
import { subtleScrollbar } from './scrollbar.ts';

const REMARK_PLUGINS = [remarkGfm];
// 「已复制」停留多久再变回「复制」
const COPIED_MS = 1500;
const PLAIN_BUTTON = 'button';
const LINK_TARGET = '_blank';
const LINK_REL = 'noreferrer';

function CodeBlock(props: ComponentProps<'pre'> & ExtraProps): ReactNode {
  const text = useText(messages);
  const [isCopied, setCopied] = useState(false);
  const { children, node: _node, className, ...rest } = props;
  // 代码块的文字以画出来的为准：语法高亮以后也是同一段
  const copy = (event: MouseEvent<HTMLButtonElement>) => {
    const code = event.currentTarget.parentElement?.querySelector('pre')?.textContent ?? '';
    void navigator.clipboard.writeText(code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), COPIED_MS);
    });
  };
  return (
    <div className={styles.codeBlock}>
      <pre {...rest} className={joinClassNames(className, subtleScrollbar)}>
        {children}
      </pre>
      <button type={PLAIN_BUTTON} className={styles.copy} onClick={copy}>
        {isCopied ? text.copied : text.copy}
      </button>
    </div>
  );
}

// 回复里的链接在新窗口打开，不把对话卡所在的页面带走
function ExternalLink(props: ComponentProps<'a'> & ExtraProps): ReactNode {
  const { node: _node, ...rest } = props;
  return <a {...rest} target={LINK_TARGET} rel={LINK_REL} />;
}

const COMPONENTS = { pre: CodeBlock, a: ExternalLink };

/**
 * 把一段 Markdown 画出来：段落、列表、加粗、行内代码、表格（GFM）、代码块（右上角「复制」）。不执行原始 HTML。
 * 内容没变时不重画，流式出字时只重画在长的那一条。
 */
export const Markdown = memo(function Markdown(props: {
  readonly text: string;
  readonly className?: string;
}): ReactNode {
  return (
    <div className={joinClassNames(styles.markdown, props.className)}>
      <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={COMPONENTS}>
        {props.text}
      </ReactMarkdown>
    </div>
  );
});
