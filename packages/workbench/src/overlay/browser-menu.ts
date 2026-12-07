import { useEffect, type RefObject } from 'react';

// 文字框里、选中的文字上暂时留着系统的菜单（拷贝、粘贴）；外壳自己的编辑菜单另写需求
const EDITABLE_SELECTOR = 'input, textarea, [contenteditable=""], [contenteditable="true"]';

function keepsSystemMenu(target: Element): boolean {
  if (target.closest(EDITABLE_SELECTOR) !== null) {
    return true;
  }
  const selection = document.getSelection();
  const hasSelection = selection !== null && selection.rangeCount > 0 && !selection.isCollapsed;
  return hasSelection && selection.getRangeAt(0).intersectsNode(target);
}

/**
 * 工作台里没人接的右键，浏览器自带的菜单（刷新、检查元素）也不出（需求 0075）：对着东西才有菜单，没东西的地方什么都不出。
 * 听在 `document` 上，React 的事件处理完才轮到它，组件、外壳出了自己的菜单都会先 `preventDefault`。
 */
export function useNoBrowserMenu(rootRef: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const handleContextMenu = (event: MouseEvent): void => {
      const target = event.target instanceof Element ? event.target : null;
      const isInWorkbench = target !== null && rootRef.current?.contains(target) === true;
      if (event.defaultPrevented || !isInWorkbench || keepsSystemMenu(target)) {
        return;
      }
      event.preventDefault();
    };
    document.addEventListener('contextmenu', handleContextMenu);
    return () => document.removeEventListener('contextmenu', handleContextMenu);
  }, [rootRef]);
}
