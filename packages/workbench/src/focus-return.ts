/** 页面的焦点（需求 0265，内核的事、插件用不着，所以不放进共享给插件的 ui）：记下此刻焦点在哪个元素上，回还焦点的函数（那个元素还在页面上才还）。整窗面板层挂上时记、撤掉以后还。 */
export function captureDocumentFocus(): () => void {
  const focused = document.activeElement;
  return () => {
    if (focused instanceof HTMLElement && focused.isConnected) {
      focused.focus();
    }
  };
}
