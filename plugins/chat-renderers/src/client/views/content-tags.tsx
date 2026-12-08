import type { ChatItemActions } from '@openatelier/ui';
import { FileBadge, joinClassNames, MarkdownLink, useText } from '@openatelier/ui';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { messages } from '../../../i18n/messages.ts';
import type { FileRef } from '../models/file-ref.ts';
import { siteOf } from '../models/site.ts';
import styles from './content.module.css';

const PLAIN_BUTTON = 'button';
const COPIED_MS = 1500;
const LINE_MARK = ':';
const TITLE_SEPARATOR = ' · ';

const ItemActionsContext = createContext<ChatItemActions | null>(null);

/** 把这一条的操作给里面的文件标签用：Markdown 的各种画法是模块里的常量，拿不到这一条的属性。 */
export const ItemActionsProvider = ItemActionsContext.Provider;

/** 点过以后写一会儿「已复制」。 */
function useCopied(): readonly [boolean, () => void] {
  const [isCopied, setCopied] = useState(false);
  useEffect(() => {
    if (!isCopied) {
      return undefined;
    }
    const timer = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [isCopied]);
  return [isCopied, () => setCopied(true)];
}

/** 一个文件：小方块、文件名、行号，点一下复制路径；完整路径悬停时看。 */
export function FileTag(props: { readonly file: FileRef }): ReactNode {
  const text = useText(messages);
  const actions = useContext(ItemActionsContext);
  const [isCopied, markCopied] = useCopied();
  const { path, name, line } = props.file;
  const location = line === null ? path : `${path}:${line}`;
  return (
    <button
      type={PLAIN_BUTTON}
      className={styles.fileTag}
      title={location + TITLE_SEPARATOR + text.copyPathHint}
      disabled={actions === null}
      onClick={() => {
        actions?.copy(location);
        markCopied();
      }}
    >
      <FileBadge path={path} />
      <span className={styles.tagName}>{isCopied ? text.copied : name}</span>
      {line === null || isCopied ? null : (
        <span className={styles.tagLine}>{LINE_MARK + line}</span>
      )}
    </button>
  );
}

/** 网站的小方块：域名首字母，颜色由域名定，同一个网站总是同一种。 */
function SiteBadge(props: { readonly url: string }): ReactNode {
  const site = siteOf(props.url);
  // 方块跟彩色方块一样是固定色：深浅主题里都压着 on-tile 的字
  const color = `hsl(${site.hue} 46% 42%)`; // style-tokens: 按域名算出来的方块色，不随主题变
  return (
    <span className={styles.site} style={{ background: color }} aria-hidden>
      {site.letter}
    </span>
  );
}

/** 一个网页链接：网站的小方块加文字，在新窗口打开。 */
export function LinkTag(props: { readonly url: string; readonly children: ReactNode }): ReactNode {
  return (
    <MarkdownLink href={props.url} className={styles.linkTag ?? ''}>
      <SiteBadge url={props.url} />
      <span className={styles.tagName}>{props.children}</span>
    </MarkdownLink>
  );
}

/** 查过的网页，一条一行：标题、域名，点了在新窗口打开。 */
export function SourceList(props: {
  readonly sources: readonly { readonly title: string; readonly url: string }[];
}): ReactNode {
  return (
    <div className={styles.sources}>
      {props.sources.map((source) => (
        <MarkdownLink key={source.url} href={source.url} className={styles.source ?? ''}>
          <SiteBadge url={source.url} />
          <span className={styles.sourceTitle}>{source.title}</span>
          <span className={styles.sourceHost}>{siteOf(source.url).host}</span>
        </MarkdownLink>
      ))}
    </div>
  );
}

/** 搜到的文件，一个一行。 */
export function FileList(props: { readonly paths: readonly string[] }): ReactNode {
  return (
    <div className={joinClassNames(styles.sources, styles.files)}>
      {props.paths.map((path) => (
        <div key={path} className={styles.file} title={path}>
          <FileBadge path={path} />
          <span className={styles.filePath}>{path}</span>
        </div>
      ))}
    </div>
  );
}
