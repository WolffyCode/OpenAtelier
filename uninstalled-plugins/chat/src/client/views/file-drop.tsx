import { Icon, joinClassNames, useText } from '@openatelier/ui';
import { useRef, useState, type DragEvent, type ReactNode } from 'react';
import { chatMessages } from '../../../i18n/chat-messages.ts';
import { carriesFiles, readDroppedFiles, type ClientFile } from './client-files.ts';
import styles from './file-drop.module.css';

const DROP_ICON = 'paperclip';
const DROP_ICON_SIZE = 26;
const COPY = 'copy';
const NOT_ALLOWED = 'none';

type DragHandler = (event: DragEvent<HTMLElement>) => void;

/** 放到 agent对话框上的那几个拖放事件，和现在是不是正拖着文件停在卡上。 */
export interface FileDrop {
  readonly isOver: boolean;
  readonly handlers: {
    readonly onDragEnter: DragHandler;
    readonly onDragOver: DragHandler;
    readonly onDragLeave: DragHandler;
    readonly onDrop: DragHandler;
  };
}

/**
 * 把文件拖进 agent对话框（照内部引擎的客户端，整块对话区都能放）：松开时读成 base64 交出去。拖的是文字不管，照浏览器原来的样子。
 * 输入框不能用时显示不能放、松开也不收；能放的时候一律拦下来，不让浏览器（Mac 客户端里是整个窗口）去打开这个文件。
 */
export function useFileDrop(
  isDisabled: boolean,
  onFiles: (reading: Promise<readonly ClientFile[]>) => void,
): FileDrop {
  const [isOver, setIsOver] = useState(false);
  // 拖过卡里的每一层都会进出一次，数到 0 才算真的离开
  const depth = useRef(0);
  const leave = () => {
    depth.current = 0;
    setIsOver(false);
  };
  const onDragEnter: DragHandler = (event) => {
    if (!carriesFiles(event.dataTransfer)) {
      return;
    }
    event.preventDefault();
    depth.current += 1;
    setIsOver(!isDisabled);
  };
  const onDragOver: DragHandler = (event) => {
    if (!carriesFiles(event.dataTransfer)) {
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = isDisabled ? NOT_ALLOWED : COPY;
  };
  const onDragLeave: DragHandler = (event) => {
    if (!carriesFiles(event.dataTransfer)) {
      return;
    }
    depth.current -= 1;
    if (depth.current <= 0) {
      leave();
    }
  };
  const onDrop: DragHandler = (event) => {
    if (!carriesFiles(event.dataTransfer)) {
      return;
    }
    event.preventDefault();
    leave();
    if (!isDisabled) {
      onFiles(readDroppedFiles(event.dataTransfer));
    }
  };
  return { isOver, handlers: { onDragEnter, onDragOver, onDragLeave, onDrop } };
}

/** 拖着文件停在卡上时盖上去的那一层。一直在，靠透明度显隐，好有个淡入淡出。 */
export function FileDropBackdrop(props: { readonly isShown: boolean }): ReactNode {
  const text = useText(chatMessages);
  return (
    <div className={joinClassNames(styles.backdrop, props.isShown && styles.shown)} aria-hidden>
      <Icon name={DROP_ICON} size={DROP_ICON_SIZE} />
      <span>{text.dropToAttach}</span>
    </div>
  );
}
