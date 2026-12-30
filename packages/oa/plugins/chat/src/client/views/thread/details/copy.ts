import { button } from '../../elements.ts'
import { icon } from '../../icons.ts'

/** Read on click, so a streaming row keeps both its button and the latest unabridged text. */
export function copyText(value: () => string, label = '复制') {
  const control = button(label, 'copy detail-copy', async () => {
    let ok = false
    try {
      await navigator.clipboard.writeText(value())
      ok = true
    } catch {
      // A denied clipboard is local to this button. The original text is still selectable.
    }
    if (!control.isConnected) return
    control.title = ok ? '已复制' : '复制失败，请选择文字后复制'
    control.setAttribute('aria-label', control.title)
    control.replaceChildren(ok ? icon('check', 15) : '复制失败')
  }, 'copy', 15)
  return control
}
