import { useEffect } from 'react';
import { EDITABLE_SELECTOR } from './editable.ts';

const FILES_TYPE = 'Files';
const NO_DROP = 'none';

/** 浏览器拿这一下拖放会不会去打开、跳走：拖的是文件，或者是拖到文字框外面的链接。往文字框里拖字、拖链接是把它插进去。 */
function wouldOpen(event: DragEvent): boolean {
  const hasFiles = event.dataTransfer?.types.includes(FILES_TYPE) === true;
  const target = event.target instanceof Element ? event.target : null;
  const isIntoField = target !== null && target.closest(EDITABLE_SELECTOR) !== null;
  return hasFiles || !isIntoField;
}

/**
 * 没人接的拖放不打开（需求 0093）：浏览器默认把拖进页面的文件、链接当成要去的地址，整个页面就跳走了。听在 `window` 的冒泡阶段，
 * 组件自己接的拖放（在 dragover、drop 里 `preventDefault` 了）先处理完、轮不到这里；没人接的拦下，dragover 时光标是「不能放」。
 * Mac 客户端的主进程另外不许窗口离开应用自己的页面（`apps/desktop/src/app-page.ts`）。
 */
export function useNoBrowserDrop(): void {
  useEffect(() => {
    const handleDragOver = (event: DragEvent): void => {
      if (event.defaultPrevented || !wouldOpen(event)) {
        return;
      }
      event.preventDefault();
      if (event.dataTransfer !== null) {
        event.dataTransfer.dropEffect = NO_DROP;
      }
    };
    const handleDrop = (event: DragEvent): void => {
      if (!event.defaultPrevented && wouldOpen(event)) {
        event.preventDefault();
      }
    };
    window.addEventListener('dragover', handleDragOver);
    window.addEventListener('drop', handleDrop);
    return () => {
      window.removeEventListener('dragover', handleDragOver);
      window.removeEventListener('drop', handleDrop);
    };
  }, []);
}
