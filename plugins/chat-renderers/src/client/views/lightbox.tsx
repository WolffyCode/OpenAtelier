import { IconButton, shortcutPopupProps, useText } from '@openatelier/ui';
import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { messages } from '../../../i18n/messages.ts';
import styles from './picture.module.css';

const PLAIN_BUTTON = 'button';
const ESCAPE = 'Escape';
const CLOSE_ICON = 'x';
const NO_REFERRER = 'no-referrer';

/** 放大看一张图：盖住整个窗口，Esc、点空处、点「关」都能关，关了焦点回到原来的图上。 */
function Lightbox(props: {
  readonly src: string;
  readonly alt: string;
  readonly onClose: () => void;
}): ReactNode {
  const text = useText(messages);
  const dialogRef = useRef<HTMLDialogElement>(null);
  // 卸掉之前先关：浏览器在关的时候把焦点还给打开前的地方，直接拿走元素就不还了
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  // Esc 只关这张图：不让它再传到外面去停对话、退出放大的卡
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === ESCAPE) {
      event.preventDefault();
      event.stopPropagation();
      props.onClose();
    }
  };
  return (
    <dialog
      ref={dialogRef}
      className={styles.lightbox}
      aria-label={props.alt}
      onKeyDown={onKeyDown}
      onClick={props.onClose}
      onClose={props.onClose}
      {...shortcutPopupProps}
    >
      <img src={props.src} alt={props.alt} />
      <div className={styles.close}>
        <IconButton icon={CLOSE_ICON} label={text.closePicture} onClick={props.onClose} />
      </div>
    </dialog>
  );
}

/** 一张能点开放大的图。图取不到时显示 `fallback`。 */
export function ZoomablePicture(props: {
  readonly src: string;
  readonly alt: string;
  readonly className: string | undefined;
  /** 至少这么宽（像素）；不给就跟着容器缩。 */
  readonly minWidth?: number;
  readonly fallback: ReactNode;
}): ReactNode {
  const text = useText(messages);
  const [isZoomed, setZoomed] = useState(false);
  const [hasFailed, setFailed] = useState(false);
  if (hasFailed) {
    return props.fallback;
  }
  return (
    <>
      <button
        type={PLAIN_BUTTON}
        className={props.className}
        style={{ minWidth: props.minWidth }}
        title={text.zoomPicture}
        onClick={() => setZoomed(true)}
      >
        <img
          src={props.src}
          alt={props.alt}
          referrerPolicy={NO_REFERRER}
          onError={() => setFailed(true)}
        />
      </button>
      {isZoomed ? (
        <Lightbox src={props.src} alt={props.alt} onClose={() => setZoomed(false)} />
      ) : null}
    </>
  );
}
