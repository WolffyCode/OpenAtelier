import { useEffect, type RefObject } from 'react';

/**
 * 工作台里没人接的右键，浏览器自带的菜单（刷新、检查元素）也不出（需求 0075）：对着东西才有菜单，没东西的地方什么都不出。
 * 听在 `document` 上，React 的事件处理完才轮到它，组件、外壳出了自己的菜单都会先 `preventDefault`；文字框和选中的文字由
 * 编辑菜单在捕获阶段先接走（`edit-menu.ts`）。
 */
export function useNoBrowserMenu(rootRef: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const handleContextMenu = (event: MouseEvent): void => {
      const target = event.target instanceof Element ? event.target : null;
      const isInWorkbench = target !== null && rootRef.current?.contains(target) === true;
      if (isInWorkbench && !event.defaultPrevented) {
        event.preventDefault();
      }
    };
    document.addEventListener('contextmenu', handleContextMenu);
    return () => document.removeEventListener('contextmenu', handleContextMenu);
  }, [rootRef]);
}
