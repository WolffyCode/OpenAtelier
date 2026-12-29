import { Shortcuts, toast, type Key } from '@openatelier/frontend-ui-base'
import type { CanvasCommand, CanvasMode } from '@openatelier/frontend-canvas'
import { BAR_BUTTON_IDS as ids } from './bar-layout.ts'
import type { Action } from './search.ts'

export const modes: { id: `oa:${string}`; mode: CanvasMode; label: string; glyph: string }[] = [
  { id: 'oa:canvas.free', mode: 'free', label: '无限画布', glyph: 'canvas-infinite' },
  { id: 'oa:canvas.right', mode: 'right', label: '向右扩展', glyph: 'canvas-grow-right' },
  { id: 'oa:canvas.down', mode: 'down', label: '向下扩展', glyph: 'canvas-grow-down' },
  { id: 'oa:canvas.fixed', mode: 'fixed', label: '固定一屏', glyph: 'canvas-fixed' },
]

type Commands = {
  invoke(name: CanvasCommand): void
  create(): void
  remove(): void
  select(): void
  search(): void
  newChat(): void
  history(): void
  toggle(): void
  settings(): void
}

export function isClient() {
  return navigator.userAgent.includes('OpenAtelierClient')
}

export function commands(host: Commands) {
  const browser = !isClient()
  const registry = new Shortcuts(/Mac|iPhone|iPad/.test(navigator.platform))
  const actions: Action[] = []
  function bind(id: Action['id'], label: string, run: () => void, hint?: string, key?: Key, glyph?: string) {
    if (key) {
      const pan = key.code.startsWith('Arrow')
      registry.register({ id, key, run, repeat: pan, editing: !pan && key.code !== 'Backspace', reserve: id === 'oa:card.reopen' })
    }
    actions.push({ id, label, run, hint, key, glyph })
  }
  const shift = (code: string, alt = false): Key => ({ code, shift: true, alt })
  const command = (name: CanvasCommand) => () => host.invoke(name)
  bind('oa:canvas.zoomIn', '放大画布', command('zoomIn'), '⇧⌘+', shift('Equal'), 'oi/general/zoomIn')
  bind('oa:canvas.zoomOut', '缩小画布', command('zoomOut'), '⇧⌘−', shift('Minus'), 'oi/general/zoomOut')
  bind('oa:canvas.actual', '回到 100%', command('actualSize'), '⇧⌘0', shift('Digit0'))
  bind('oa:canvas.fit', '看全部', command('fitAll'), '⇧⌘1', shift('Digit1'), 'image/fitContent')
  bind('oa:canvas.focus', '对准焦点卡', command('revealFocused'), '⇧⌘2', shift('Digit2'), 'general/locate')
  bind('oa:canvas.left', '向左平移', command('panLeft'), '⇧⌘←', shift('ArrowLeft'), 'arrow-left')
  bind('oa:canvas.rightward', '向右平移', command('panRight'), '⇧⌘→', shift('ArrowRight'), 'arrow-right')
  bind('oa:canvas.up', '向上平移', command('panUp'), '⇧⌘↑', shift('ArrowUp'), 'arrow-up')
  bind('oa:canvas.downward', '向下平移', command('panDown'), '⇧⌘↓', shift('ArrowDown'), 'arrow-down')
  bind('oa:card.new', '新增卡片', command('newCard'), '⇧⌘D', shift('KeyD'), 'general/add')
  bind(ids.search, '搜索', host.search, '⇧⌘F', shift('KeyF'), 'general/search')
  bind(ids.newSession, '新会话', host.newChat, '⌥⇧⌘N', shift('KeyN', true), 'session-new')
  bind(ids.sessions, '会话', host.history, undefined, undefined, 'oi/toolwindows/agents')
  bind('oa:canvas.switch', '切换画布', host.select, '⇧⌘J', shift('KeyJ'))
  bind('oa:canvas.new', '新建画布', host.create, '⇧⌘E', shift('KeyE'), 'general/add')
  bind('oa:canvas.remove', '删除画布…', host.remove, '⌥⇧⌘⌫', shift('Backspace', true), 'general/delete')
  bind('oa:bars.toggle', '隐藏边栏 / 显示边栏', host.toggle, '⇧⌘\\', shift('Backslash'), 'general/hide')
  bind('oa:bars.editor', '画布设计…', host.settings)
  bind('oa:card.maximize', '放大 / 还原焦点卡', command('maximize'), '⇧⌘↩', shift('Enter'), 'max-arrows')
  const tabPrefix = browser ? '⌥⇧⌘' : '⇧⌘'
  bind('oa:card.reopen', '重开刚关的卡', command('reopenCard'), '⇧⌘R', shift('KeyR'), 'general/undo')
  bind('oa:tab.close', '关闭页签', command('closeTab'), tabPrefix + 'W', shift('KeyW', browser), 'general/close')
  bind('oa:tab.new', '新增页签', command('newTab'), tabPrefix + 'T', shift('KeyT', browser), 'general/add')
  bind('oa:card.pin', '固定 / 取消固定', command('pin'))
  bind(ids.minimap, '小地图', command('minimap'))
  bind('oa:canvas.arrange', '整理卡片', command('arrange'))
  if (!browser) {
    for (const code of ['KeyW', 'KeyT', 'KeyN']) {
      registry.register({
        id: `oa:client.reserve${code}`, key: { code }, reserve: true, editing: true,
        run() { if (code === 'KeyW') toast('关页签按 ⇧⌘W') },
      })
    }
  }
  registry.register({ id: 'oa:canvas.keypadIn', key: shift('NumpadAdd'), run: command('zoomIn'), editing: true })
  registry.register({ id: 'oa:canvas.keypadOut', key: shift('NumpadSubtract'), run: command('zoomOut'), editing: true })
  registry.register({ id: 'oa:canvas.escape', key: { code: 'Escape', primary: false }, run: command('escape') })
  const shortcut = (id: Action['id']) => actions.find(item => item.id === id)?.hint
  return { actions, registry, shortcut, dispose: registry.listen() }
}
