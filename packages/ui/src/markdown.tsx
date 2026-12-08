import { createElement, memo, useMemo, useState, type ComponentProps, type ReactNode } from 'react';
import ReactMarkdown, { type Components, type ExtraProps } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { CodeLines } from './code-lines.tsx';
import { joinClassNames } from './controls.tsx';
import { useText } from './i18n.tsx';
import { GROWING_PROPERTY, rehypeLiveWords } from './live-words.ts';
import { markdownTableOf, textOf, type MarkdownTable } from './markdown-table.ts';
import styles from './markdown.module.css';
import { messages } from './messages.ts';
import { subtleScrollbar } from './scrollbar.ts';

const REMARK_PLUGINS = [remarkGfm];
const LIVE_PLUGINS: ComponentProps<typeof ReactMarkdown>['rehypePlugins'] = [
  [rehypeLiveWords, { wordClassName: styles.word ?? '' }],
];
// 「已复制」停留多久再变回「复制」
const COPIED_MS = 1500;
const PLAIN_BUTTON = 'button';
const LINK_TARGET = '_blank';
const LINK_REL = 'noreferrer';
const NO_REFERRER = 'no-referrer';
const LAZY = 'lazy';
const LANGUAGE_CLASS = /(?:^|\s)language-(?<language>\S+)/u;
const OPENABLE_LINK = /^(?:https?:|mailto:)/iu;

/** 一个代码块：代码、写在围栏后面的语言（没写为 `null`）、是不是还在写。 */
export interface MarkdownCodeProps {
  readonly code: string;
  readonly language: string | null;
  readonly isGrowing: boolean;
}

/** 一个链接：地址（已经去掉会执行脚本的）和链接的文字。 */
export interface MarkdownLinkProps {
  readonly href: string;
  readonly children: ReactNode;
}

/** 一张图片。 */
export interface MarkdownImageProps {
  readonly src: string;
  readonly alt: string;
}

// 用方法签名取函数类型，各种组件才能放进来
type Part<Props> = { render(props: Props): ReactNode }['render'];

/**
 * 按位置换掉 Markdown 的画法，没给的用自带的。要在模块里定成常量：每次换一个新对象，整段都会重画。
 */
export interface MarkdownParts {
  readonly codeBlock?: Part<MarkdownCodeProps>;
  readonly inlineCode?: Part<{ readonly text: string }>;
  readonly table?: Part<{ readonly table: MarkdownTable }>;
  readonly link?: Part<MarkdownLinkProps>;
  readonly image?: Part<MarkdownImageProps>;
}

/** 自带的代码块：上面一行是语言和「复制」，代码按语言上色。 */
export function MarkdownCode(props: MarkdownCodeProps): ReactNode {
  const text = useText(messages);
  const [isCopied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard.writeText(props.code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), COPIED_MS);
    });
  };
  return (
    <div className={styles.codeBlock}>
      <div className={styles.codeHead}>
        <span>{props.language}</span>
        <button type={PLAIN_BUTTON} className={styles.copy} onClick={copy}>
          {isCopied ? text.copied : text.copy}
        </button>
      </div>
      <CodeLines code={props.code} language={props.language} className={styles.codeBody ?? ''} />
    </div>
  );
}

/** 自带的链接：在新窗口打开，不把 agent对话框所在的页面带走；不是网页、邮件地址的点不开，只显示文字。 */
export function MarkdownLink(
  props: MarkdownLinkProps & { readonly className?: string },
): ReactNode {
  if (!OPENABLE_LINK.test(props.href)) {
    return <span title={props.href}>{props.children}</span>;
  }
  return (
    <a href={props.href} className={props.className} target={LINK_TARGET} rel={LINK_REL}>
      {props.children}
    </a>
  );
}

function DefaultTable(props: { readonly children: ReactNode }): ReactNode {
  return (
    <div className={joinClassNames(styles.tableScroll, subtleScrollbar)}>
      <table>{props.children}</table>
    </div>
  );
}

function codePropsOf(node: ExtraProps['node']): MarkdownCodeProps {
  const code = node?.children.find((child) => child.type === 'element');
  const classNames = code?.properties['className'];
  const className = Array.isArray(classNames) ? classNames.join(' ') : '';
  return {
    code: code === undefined ? '' : textOf(code).replace(/\n$/u, ''),
    language: LANGUAGE_CLASS.exec(className)?.groups?.['language'] ?? null,
    isGrowing: node?.properties[GROWING_PROPERTY] === true,
  };
}

function componentsOf(parts: MarkdownParts): Components {
  const { inlineCode, table, image } = parts;
  const codeBlock = parts.codeBlock ?? MarkdownCode;
  const LinkView = parts.link ?? MarkdownLink;
  return {
    pre: ({ node }) => createElement(codeBlock, codePropsOf(node)),
    a: ({ href, children }) => <LinkView href={href ?? ''}>{children}</LinkView>,
    img: ({ src, alt }: ComponentProps<'img'>) => {
      const source = typeof src === 'string' ? src : '';
      return image === undefined ? (
        <img src={source} alt={alt ?? ''} loading={LAZY} referrerPolicy={NO_REFERRER} />
      ) : (
        createElement(image, { src: source, alt: alt ?? '' })
      );
    },
    table: ({ node, children }) =>
      table === undefined || node === undefined ? (
        <DefaultTable>{children}</DefaultTable>
      ) : (
        createElement(table, { table: markdownTableOf(node, children) })
      ),
    // 代码块里的 code 由上面的 pre 整块画，走到这里的都是行内代码
    ...(inlineCode === undefined
      ? {}
      : {
          code: ({ node }: ExtraProps) =>
            createElement(inlineCode, { text: node === undefined ? '' : textOf(node) }),
        }),
  };
}

const NO_PARTS: MarkdownParts = {};

/**
 * 把一段 Markdown 画出来：段落、列表、加粗、行内代码、表格（GFM）、代码块（语言、复制、上色）。不执行原始 HTML。
 * 内容没变时不重画，流式出字时只重画在长的那一条；`isLive` 表示还在长：最后一块的新词淡入，末尾一个光标。
 */
export const Markdown = memo(function Markdown(props: {
  readonly text: string;
  readonly className?: string;
  readonly parts?: MarkdownParts;
  readonly isLive?: boolean;
}): ReactNode {
  const { text, className, parts = NO_PARTS, isLive = false } = props;
  const components = useMemo(() => componentsOf(parts), [parts]);
  return (
    <div className={joinClassNames(styles.markdown, isLive && styles.live, className)}>
      <ReactMarkdown
        remarkPlugins={REMARK_PLUGINS}
        rehypePlugins={isLive ? LIVE_PLUGINS : null}
        components={components}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
});
