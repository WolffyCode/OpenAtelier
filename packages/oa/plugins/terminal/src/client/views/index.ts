import type { ComponentView } from '@openatelier/frontend-canvas'
import type { UI } from '@openatelier/frontend-plugin-kernel'
import type { TerminalCommands, TerminalSnapshot } from '../model/index.ts'
import { attachInput } from './input/index.ts'
import type { TerminalScreen } from './screen/index.ts'
import { TerminalViewport } from './screen/viewport.ts'
import { TerminalSearch } from './search/index.ts'

interface TerminalViewOptions {
  root: HTMLElement
  model: TerminalCommands
  ui: Pick<UI, 'confirm' | 'toast'>
}

/** The screen reads these from the model. A value that did not change is not applied again: a font redraws everything. */
function followAppearance(screen: TerminalScreen, model: TerminalCommands) {
  let applied: TerminalSnapshot | undefined
  function apply() {
    const next = model.getSnapshot()
    const { settings, fontSize } = next
    const isSameFont = applied?.settings.font === settings.font && applied.fontSize === fontSize
    if (!isSameFont) screen.setFont(settings.font, fontSize)
    if (applied?.settings.colors !== settings.colors) screen.setTheme(settings.colors)
    screen.setBrightDimText(settings.brightenDimText)
    applied = next
  }
  apply()
  return model.subscribe(apply)
}

/** The search field is part of the terminal, so moving there does not leave it. A window in the background does. */
function followFocus(element: HTMLElement, commands: TerminalCommands['commands']) {
  const isInside = (event: FocusEvent) => event.relatedTarget instanceof Node && element.contains(event.relatedTarget)
  const enter = (event: FocusEvent) => { if (!isInside(event)) commands.enter() }
  const leave = (event: FocusEvent) => { if (!isInside(event)) commands.leave() }
  element.addEventListener('focusin', enter)
  element.addEventListener('focusout', leave)
  return () => {
    element.removeEventListener('focusin', enter)
    element.removeEventListener('focusout', leave)
  }
}

/** Draws one terminal tab. Everything that outlives the view is in the model. */
export function mountTerminal({ root, model, ui }: TerminalViewOptions): ComponentView {
  const { commands } = model
  const host = document.createElement('div')
  host.style.cssText = 'flex:1;min-width:0;min-height:0'
  root.append(host)
  const notify = (message: string) => { ui.toast(message) }

  function attach(screen: TerminalScreen) {
    const search = new TerminalSearch(screen)
    const input = attachInput(screen, {
      onBytes: commands.bytes, clear: commands.clear, setFontSize: commands.setFontSize,
      find: () => search.open(), notify,
      fontSize: () => model.getSnapshot().fontSize,
      copyOnSelect: () => model.getSnapshot().settings.copyOnSelect,
      confirmPaste: () => ui.confirm({ title: '粘贴多行内容？', body: '每一行都会马上执行。', accept: '粘贴' }),
    })
    const cleanup = [
      followAppearance(screen, model), followFocus(screen.element, commands), model.attach(screen),
      () => search.dispose(), () => input.dispose(),
    ]
    return () => { for (const dispose of cleanup) dispose() }
  }

  const viewport = new TerminalViewport(host, {
    onSize: commands.resize, attach,
    onText(text) {
      // Only a paste can be larger than one message to the backend.
      try { commands.text(text) } catch { notify('内容太大，没有粘贴') }
    },
  })
  return {
    onShow: () => viewport.onShow(),
    onHide: () => viewport.onHide(),
    onZoom: zoom => viewport.onZoom(zoom),
    onDragStart: () => viewport.onDragStart(),
    onDragEnd: () => viewport.onDragEnd(),
    focus: () => viewport.focus(),
    dispose() {
      viewport.dispose()
      host.remove()
    },
  }
}
