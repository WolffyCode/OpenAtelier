/** Menus and tooltips on their own, at the edges of the window and in the middle of it. */
import { useState, type CSSProperties } from 'react'
import { installStyle, theme } from '@openatelier/frontend-ui-base'
import { Menu, mountReact, Tooltip, type MenuEntry } from '@openatelier/frontend-ui-react'

const picked: string[] = []
const items: readonly MenuEntry[] = [
  { type: 'label', id: 'title', text: '版本' },
  { id: 'new', label: '新版', checked: true },
  { id: 'old', label: '旧版', checked: false, disabled: true, disabledReason: '太旧了' },
  { type: 'separator', id: 'line' },
  { id: 'first', label: '首版', checked: false, note: '一月' },
]

function Picker({ name, autoFocus = false, style }: { name: string; autoFocus?: boolean; style?: CSSProperties }) {
  const [isOpen, setOpen] = useState(false)
  const button = <button type="button" onClick={() => { setOpen(!isOpen) }}>{name}</button>
  return <div style={style} onClick={() => { picked.push('around') }}>
    <Menu open={isOpen} anchor={button} items={items} autoFocus={autoFocus} onClose={() => { setOpen(false) }}
      onSelect={(id) => {
        picked.push(id)
        setOpen(false)
      }} />
  </div>
}

function RightClick() {
  const [at, setAt] = useState<{ x: number; y: number }>()
  return <button type="button" onContextMenu={(event) => {
    event.preventDefault()
    setAt({ x: event.clientX, y: event.clientY })
  }}>
    右键
    {at && <Menu open autoFocus anchorPoint={at} items={[{ id: 'restore', label: '恢复默认' }]} onClose={() => { setAt(undefined) }}
      onSelect={(id) => {
        picked.push(id)
        setAt(undefined)
      }} />}
  </button>
}

function Page() {
  const [isInert, setInert] = useState(false)
  control.setInert = setInert
  return <>
    <div inert={isInert} style={{ display: 'grid', gap: 12, justifyItems: 'start', padding: 200 }}>
      <Picker name="自己走进去" />
      <Picker name="直接进去" autoFocus />
      <RightClick />
      <Tooltip label="设置" shortcutKeys={['⌘', ',']} side="right"><button type="button">中间</button></Tooltip>
      <Tooltip label="旁边"><button type="button">挨着</button></Tooltip>
      <input aria-label="别处" />
    </div>
    <Picker name="底下" style={{ position: 'fixed', right: 4, bottom: 4 }} />
    <Tooltip label="右边放不下" side="right"><button type="button" style={{ position: 'fixed', right: 4, top: 100 }}>右边</button></Tooltip>
    <Tooltip label="下面放不下" portal><button type="button" style={{ position: 'fixed', left: 300, bottom: 4 }}>下面</button></Tooltip>
  </>
}

const control = { picked, setInert(_isInert: boolean) {} }
declare global { interface Window { primitives: typeof control } }
window.primitives = control
installStyle(theme)
mountReact(document.body, <Page />, () => {})
