import type { StoredFile } from '@openatelier/sdk';
import { joinClassNames, useText } from '@openatelier/ui';
import { useEffect, useState, type ReactNode } from 'react';
import { chatMessages } from '../../../i18n/chat-messages.ts';
import type { UploadedImages } from '../models/chat-attachments.ts';
import styles from './attachments.module.css';
import { ChatPopover } from './chat-popover.tsx';

const PLAIN_BUTTON = 'button';

/** 一张发出去的图：读回来之前先占位，点开看大图。 */
function SentImage(props: {
  readonly image: StoredFile;
  readonly images: UploadedImages;
  readonly onRead: (path: string) => void;
}): ReactNode {
  const text = useText(chatMessages);
  const [isOpen, setOpen] = useState(false);
  const { image, images, onRead } = props;
  const source = images[image.path];
  useEffect(() => {
    if (!(image.path in images)) {
      onRead(image.path);
    }
  }, [image.path, images, onRead]);
  if (typeof source !== 'string') {
    return <span className={joinClassNames(styles.sentImage, styles.loading)} />;
  }
  return (
    <span className={styles.anchor}>
      <button
        type={PLAIN_BUTTON}
        className={styles.zoom}
        aria-label={text.imageViewer}
        onClick={() => setOpen(true)}
      >
        <img className={styles.sentImage} src={source} alt={image.name} />
      </button>
      <ChatPopover isOpen={isOpen} onClose={() => setOpen(false)} label={text.imageViewer}>
        <div className={styles.viewer}>
          <img className={styles.viewerImage} src={source} alt={image.name} />
        </div>
      </ChatPopover>
    </span>
  );
}

/** 自己发出去的那条消息上面那一排图；没带图就不占地方。 */
export function SentImages(props: {
  readonly images: readonly StoredFile[];
  readonly loaded: UploadedImages;
  readonly onRead: (path: string) => void;
}): ReactNode {
  if (props.images.length === 0) {
    return null;
  }
  return (
    <div className={styles.sent}>
      {props.images.map((image) => (
        <SentImage key={image.id} image={image} images={props.loaded} onRead={props.onRead} />
      ))}
    </div>
  );
}
