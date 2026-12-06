import { joinClassNames, shortcutPopupProps, subtleScrollbar } from '@openatelier/ui';
import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import styles from './chat.module.css';
import { ROLES } from './aria.ts';

const ESCAPE = 'Escape';

/**
 * 输入区里往上开的弹层：⚙、位置、CLI 和模型、强度、模式都用它。点外面或按 Esc 关；Esc 处理了就不往外传，
 * 卡片不会因此还原放大、对话也不会被停止。
 */
export function ChatPopover(props: {
  readonly isOpen: boolean;
  readonly onClose: () => void;
  readonly label: string;
  readonly className?: string | undefined;
  readonly children: ReactNode;
}): ReactNode {
  const { isOpen, onClose } = props;
  const boxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!isOpen) {
      return undefined;
    }
    boxRef.current?.focus();
    const closeOnOutside = (event: PointerEvent) => {
      const anchor = boxRef.current?.parentElement;
      if (event.target instanceof Node && anchor?.contains(event.target) !== true) {
        onClose();
      }
    };
    document.addEventListener('pointerdown', closeOnOutside);
    return () => document.removeEventListener('pointerdown', closeOnOutside);
  }, [isOpen, onClose]);
  if (!isOpen) {
    return null;
  }
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== ESCAPE) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    onClose();
  };
  return (
    <div
      ref={boxRef}
      role={ROLES.dialog}
      aria-label={props.label}
      tabIndex={-1}
      className={joinClassNames(styles.popover, subtleScrollbar, props.className)}
      {...shortcutPopupProps}
      onKeyDown={onKeyDown}
    >
      {props.children}
    </div>
  );
}
