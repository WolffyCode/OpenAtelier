import {
  MarkdownLink,
  type MarkdownImageProps,
  type MarkdownLinkProps,
  type MarkdownParts,
} from '@openatelier/ui';
import type { ReactNode } from 'react';
import { fileRefOf } from '../models/file-ref.ts';
import { siteOf } from '../models/site.ts';
import { FileTag, LinkTag } from './content-tags.tsx';
import { DataTable } from './data-table.tsx';
import { ZoomablePicture } from './lightbox.tsx';
import { ReplyCodeBlock } from './mermaid-view.tsx';
import styles from './picture.module.css';

const WEB_URL = /^https?:\/\//iu;

// 行内代码里是一个文件的画成文件标签，别的照旧
function ReplyInlineCode(props: { readonly text: string }): ReactNode {
  const file = fileRefOf(props.text);
  return file === null ? <code>{props.text}</code> : <FileTag file={file} />;
}

function decodedPath(href: string): string {
  try {
    return decodeURIComponent(href);
  } catch {
    // 不是按网址编码写的路径（里面有单独的 %）：照原样用
    return href;
  }
}

// 光写一个网址的只显示域名，有文字的显示文字；指向文件的当文件
function ReplyLink(props: MarkdownLinkProps): ReactNode {
  const { href, children } = props;
  if (WEB_URL.test(href)) {
    return <LinkTag url={href}>{children === href ? siteOf(href).host : children}</LinkTag>;
  }
  const file = fileRefOf(decodedPath(href));
  return file === null ? (
    <MarkdownLink href={href}>{children}</MarkdownLink>
  ) : (
    <FileTag file={file} />
  );
}

// 网上的图直接显示；本机的图要等读图片的接口，先给出是哪个文件。取不到时留下地址
function ReplyImage(props: MarkdownImageProps): ReactNode {
  const { src, alt } = props;
  if (!WEB_URL.test(src)) {
    const file = fileRefOf(decodedPath(src));
    return file === null ? alt : <FileTag file={file} />;
  }
  const label = alt === '' ? siteOf(src).host : alt;
  return (
    <ZoomablePicture
      key={src}
      src={src}
      alt={label}
      className={styles.thumbnail}
      fallback={<LinkTag url={src}>{label}</LinkTag>}
    />
  );
}

/** 回复里各种内容的画法。 */
export const REPLY_PARTS: MarkdownParts = {
  codeBlock: ReplyCodeBlock,
  inlineCode: ReplyInlineCode,
  link: ReplyLink,
  image: ReplyImage,
  table: DataTable,
};
