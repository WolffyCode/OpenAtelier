import { joinClassNames } from '@openatelier/ui';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useState,
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
} from 'react';
import styles from './settings-panel.module.css';

const DIALOG_ROLE = 'dialog';

/** 打开时焦点挪进弹层（里面已经有东西拿着焦点就不动），关掉时还给打开之前有焦点的元素。 */
function useFocusInside(element: HTMLElement | null): void {
  // 第一次渲染时弹层还没挂上去，这时的焦点就是打开之前的那个
  const [previousFocus] = useState(() => document.activeElement);
  useLayoutEffect(() => {
    if (element !== null && !element.contains(document.activeElement)) {
      element.focus({ preventScroll: true });
    }
  }, [element]);
  // 还焦点放在 passive effect 的卸载里：这时同一次提交里背后的 inert 已经撤掉，inert 的元素拿不到焦点
  useEffect(
    () => () => {
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) {
        previousFocus.focus({ preventScroll: true });
      }
    },
    [previousFocus],
  );
}

/**
 * 整窗弹层的框（需求 0035、0219）：压暗整个窗口、居中一个对话框；点压暗处关；焦点进出。Esc 由里面自己处理
 * （设置面板一层层往外退）。现在只有设置面板用；框多大、长什么样由用的那一方给 `boxClassName`。
 */
export function OverlayFrame(props: {
  readonly label: string;
  readonly onDismiss: () => void;
  readonly scrimClassName?: string | undefined;
  readonly scrimStyle?: CSSProperties | undefined;
  readonly boxClassName: string | undefined;
  readonly onScrim?: ((scrim: HTMLDivElement | null) => void) | undefined;
  readonly onBox?: ((box: HTMLDivElement | null) => void) | undefined;
  readonly children: ReactNode;
}): ReactNode {
  const { onDismiss, onBox } = props;
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const attachBox = useCallback(
    (element: HTMLDivElement | null) => {
      setBox(element);
      onBox?.(element);
    },
    [onBox],
  );
  useFocusInside(box);
  const dismissOnScrim = (event: PointerEvent): void => {
    if (event.target === event.currentTarget) {
      onDismiss();
    }
  };
  return (
    <div
      ref={props.onScrim}
      className={joinClassNames(styles.scrim, props.scrimClassName)}
      style={props.scrimStyle}
      onPointerDown={dismissOnScrim}
    >
      <div
        ref={attachBox}
        role={DIALOG_ROLE}
        aria-modal
        aria-label={props.label}
        tabIndex={-1}
        className={props.boxClassName}
      >
        {props.children}
      </div>
    </div>
  );
}
