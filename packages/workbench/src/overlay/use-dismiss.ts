import { useEffect, type RefObject } from 'react';

/** 在弹层外面按下指针、或者按 Esc 时关掉它。 */
export function useDismiss(ref: RefObject<HTMLElement | null>, onDismiss: () => void): void {
  useEffect(() => {
    const handlePointerDown = (event: PointerEvent): void => {
      const isInside = event.target instanceof Node && ref.current?.contains(event.target) === true;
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
  }, [ref, onDismiss]);
}
