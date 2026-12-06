import type { UploadedFileAttachment } from '@openatelier/sdk';
import { Icon, IconButton, joinClassNames, useText } from '@openatelier/ui';
import { useEffect, type ReactNode } from 'react';
import { chatMessages } from '../../../i18n/chat-messages.ts';
import type { UploadedImages } from '../models/chat-attachments.ts';
import styles from './attachments.module.css';

const DROP_ICON = 'x';
const ICON_SIZE = 12;
const IMAGE = 'image';
const BYTES_IN_KB = 1024;
const KB_UNTIL_MB = 1024;
const ONE_DECIMAL = 1;

const KIND_ICONS: Readonly<Record<string, string>> = {
  pdf: 'file-text',
  md: 'file-text',
  txt: 'file-text',
  json: 'code',
  ts: 'code',
  tsx: 'code',
  js: 'code',
  log: 'terminal',
  zip: 'layers',
};
const OTHER_ICON = 'file-text';

/** 按扩展名挑个图标。 */
function iconOf(name: string): string {
  const dot = name.lastIndexOf('.');
  const extension = dot === -1 ? '' : name.slice(dot + 1).toLowerCase();
  return KIND_ICONS[extension] ?? OTHER_ICON;
}

/** 字节数写成看得懂的大小。 */
export function sizeText(size: number): string {
  const kb = size / BYTES_IN_KB;
  if (kb < KB_UNTIL_MB) {
    return `${Math.max(Math.round(kb), 1)} KB`;
  }
  return `${(kb / KB_UNTIL_MB).toFixed(ONE_DECIMAL)} MB`;
}

/** 一张图：读回来之前先占位。 */
function ImageChip(props: {
  readonly file: UploadedFileAttachment;
  readonly images: UploadedImages;
  readonly onRead: (path: string) => void;
}): ReactNode {
  const { file, images, onRead } = props;
  const source = images[file.path];
  useEffect(() => {
    if (!(file.path in images)) {
      onRead(file.path);
    }
  }, [file.path, images, onRead]);
  if (typeof source !== 'string') {
    return <span className={joinClassNames(styles.thumb, styles.loading)} />;
  }
  return <img className={styles.thumb} src={source} alt={file.name} />;
}

/** 一个附件：图片是缩略图，别的是图标加名字和大小；右上角 ✕ 去掉。 */
function Chip(props: {
  readonly file: UploadedFileAttachment;
  readonly images: UploadedImages;
  readonly onRead: (path: string) => void;
  readonly onDrop: (id: string) => void;
}): ReactNode {
  const text = useText(chatMessages);
  const { file } = props;
  return (
    <span className={joinClassNames(styles.chip, file.role === IMAGE && styles.imageChip)}>
      {file.role === IMAGE ? (
        <ImageChip file={file} images={props.images} onRead={props.onRead} />
      ) : (
        <>
          <Icon name={iconOf(file.name)} size={ICON_SIZE} />
          <span className={styles.name}>{file.name}</span>
          <span className={styles.size}>{sizeText(file.size)}</span>
        </>
      )}
      <span className={styles.drop}>
        <IconButton
          icon={DROP_ICON}
          iconSize={ICON_SIZE}
          label={text.attachmentDrop}
          onClick={() => props.onDrop(file.id)}
        />
      </span>
    </span>
  );
}

/** 输入框里顶上那一排附件；没有就不占地方。 */
export function AttachmentChips(props: {
  readonly files: readonly UploadedFileAttachment[];
  readonly images: UploadedImages;
  readonly onRead: (path: string) => void;
  readonly onDrop: (id: string) => void;
}): ReactNode {
  if (props.files.length === 0) {
    return null;
  }
  return (
    <div className={styles.chips}>
      {props.files.map((file) => (
        <Chip
          key={file.id}
          file={file}
          images={props.images}
          onRead={props.onRead}
          onDrop={props.onDrop}
        />
      ))}
    </div>
  );
}
