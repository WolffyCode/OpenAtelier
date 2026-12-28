import { icon, type IconName } from './icons.ts'

/** Strings are always plain text, including model output and directory names. */
export function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, ...children: (Node | string)[]) {
  const node = document.createElement(tag)
  node.className = className
  node.append(...children)
  return node
}

export function button(label: string, className: string, press?: () => void, glyph?: IconName, size = 16) {
  const node = element('button', className, glyph ? icon(glyph, size) : label)
  node.type = 'button'
  node.title = label
  node.setAttribute('aria-label', label)
  if (press) node.addEventListener('click', press)
  else {
    node.disabled = true
    node.title = label + '（暂不可用）'
  }
  return node
}

export function copy(text: string) {
  const control = button('复制', 'copy', () => {
    if (!navigator.clipboard) {
      control.title = '剪贴板不可用'
      return
    }
    void navigator.clipboard.writeText(text).then(
      () => { control.replaceChildren(icon('check', 15)) },
      () => { control.title = '未能写入剪贴板' },
    )
  }, 'copy', 15)
  return control
}
