import { joinClassNames, shortcutPopupProps } from '@openatelier/ui';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { popoverPlaceOf } from '../models/popover-place.ts';
import { ROLES } from './aria.ts';
import styles from './picker.module.css';

const ESCAPE = 'Escape';
const MANUAL = 'manual';

/**
 * 摆到按钮正上方；给了 `alignTo` 就左边跟它对齐（上下还是看按钮）。弹层变大变小、窗口变了、有东西滚了都重新摆。
 * 返回不再跟着的函数。
 */
export function keepPlaced(
  box: HTMLElement,
  anchor: Element,
  alignTo: Element | null = null,
): () => void {
  const place = () => {
    const size = { width: box.offsetWidth, height: box.offsetHeight };
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    const button = anchor.getBoundingClientRect();
    const left = alignTo?.getBoundingClientRect().left ?? button.left;
    const placed = popoverPlaceOf({ left, top: button.top, bottom: button.bottom }, size, viewport);
    const { top } = placed;
    box.style.left = `${placed.left}px`;
    box.style.top = `${top}px`;
  };
  place();
  const observer = new ResizeObserver(place);
  observer.observe(box);
  window.addEventListener('resize', place);
  document.addEventListener('scroll', place, true);
  return () => {
    observer.disconnect();
    window.removeEventListener('resize', place);
    document.removeEventListener('scroll', place, true);
  };
}

/** 打开时放进顶层、摆好、拿焦点；关了把焦点还给打开前的地方（用户已经点了别处就不抢）。 */
function useTopLayer(
  boxRef: RefObject<HTMLDivElement | null>,
  isOpen: boolean,
  alignToClosest: string | undefined,
): void {
  useLayoutEffect(() => {
    const box = boxRef.current;
    const anchor = box?.parentElement ?? null;
    if (!isOpen || box === null || anchor === null) {
      return undefined;
    }
    const previous = document.activeElement;
    box.showPopover();
    const alignTo = alignToClosest === undefined ? null : anchor.closest(alignToClosest);
    const stopPlacing = keepPlaced(box, anchor, alignTo);
    box.focus({ preventScroll: true });
    return () => {
      stopPlacing();
      const isFocusLost =
        document.activeElement === document.body || box.contains(document.activeElement);
      if (isFocusLost && previous instanceof HTMLElement) {
        previous.focus({ preventScroll: true });
      }
    };
  }, [boxRef, isOpen, alignToClosest]);
}

function useCloseOnOutside(
  boxRef: RefObject<HTMLDivElement | null>,
  isOpen: boolean,
  onClose: () => void,
): void {
  useEffect(() => {
    if (!isOpen) {
      return undefined;
    }
    const closeOnOutside = (event: PointerEvent) => {
      const anchor = boxRef.current?.parentElement;
      if (event.target instanceof Node && anchor?.contains(event.target) !== true) {
        onClose();
      }
    };
    document.addEventListener('pointerdown', closeOnOutside, true);
    return () => document.removeEventListener('pointerdown', closeOnOutside, true);
  }, [boxRef, isOpen, onClose]);
}

/**
 * 输入区的弹层：从它旁边的按钮正上方弹出。放进浏览器的顶层，不会被卡片裁掉；在 DOM 里还留在 agent对话框里，
 * 按键照旧归这张卡。点外面或按 Esc 关，关了把焦点还给打开前的地方；Esc 处理了就不往外传，
 * 卡片不会因此还原放大、对话也不会被停止。
 */
export function ChatPopover(props: {
  readonly isOpen: boolean;
  readonly onClose: () => void;
  readonly label: string;
  readonly className?: string | undefined;
  /** 左边跟按钮外面哪一层对齐（选择器，往上找最近的那个）；不给就跟按钮对齐。 */
  readonly alignToClosest?: string | undefined;
  /** 弹层自己的按键；处理了就 `preventDefault`。 */
  readonly onKeyDown?: ((event: KeyboardEvent<HTMLDivElement>) => void) | undefined;
  readonly children: ReactNode;
}): ReactNode {
  const { isOpen, onClose } = props;
  const boxRef = useRef<HTMLDivElement>(null);
  useTopLayer(boxRef, isOpen, props.alignToClosest);
  useCloseOnOutside(boxRef, isOpen, onClose);
  if (!isOpen) {
    return null;
  }
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== ESCAPE || event.nativeEvent.isComposing) {
      props.onKeyDown?.(event);
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    onClose();
  };
  return (
    <div
      ref={boxRef}
      popover={MANUAL}
      role={ROLES.dialog}
      aria-label={props.label}
      tabIndex={-1}
      className={joinClassNames(styles.popover, props.className)}
      {...shortcutPopupProps}
      onKeyDown={onKeyDown}
    >
      {props.children}
    </div>
  );
}
