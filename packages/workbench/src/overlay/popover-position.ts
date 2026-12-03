const EDGE_MARGIN = 8;

/** 弹层的左上角：尽量放在 anchor，超出窗口就往回挪，保证整个弹层看得见。 */
export function fitIntoWindow(
  anchor: { readonly x: number; readonly y: number },
  size: { readonly width: number; readonly height: number },
): { left: number; top: number } {
  const maxLeft = window.innerWidth - size.width - EDGE_MARGIN;
  const maxTop = window.innerHeight - size.height - EDGE_MARGIN;
  return {
    left: Math.max(EDGE_MARGIN, Math.min(anchor.x, maxLeft)),
    top: Math.max(EDGE_MARGIN, Math.min(anchor.y, maxTop)),
  };
}
