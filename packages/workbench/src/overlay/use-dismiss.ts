import { useEffect, type RefObject } from 'react';

/**
 * 在弹层外面按下指针、或者按 Esc 时关掉它。`openerRef` 是打开它的那个按钮：在按钮上按下不算外面，
 * 交给按钮自己开关（不然先被这里关掉、松手时按钮又把它打开）。
 */
export function useDismiss(
  ref: RefObject<HTMLElement | null>,
  onDismiss: () => void,
  openerRef?: RefObject<HTMLElement | null>,
): void {
  useEffect(() => {
    const handlePointerDown = (event: PointerEvent): void => {
      const target = event.target instanceof Node ? event.target : null;
      const isInside =
        target !== null &&
        (ref.current?.contains(target) === true || openerRef?.current?.contains(target) === true);
      if (!isInside) {
        onDismiss();
      }
    };
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onDismiss();
      }
    };
    document.addEventListener('pointerdown', handlePointerDown, true);
    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true);
      document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [ref, onDismiss, openerRef]);
}
