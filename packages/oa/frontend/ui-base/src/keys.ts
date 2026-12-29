/** Physical key binding. System editing and IME input win over window commands. */
export type Key = { code: string; shift?: boolean; alt?: boolean; primary?: boolean }
export type Shortcut = {
  id: `oa:${string}`
  key: Key
  repeat?: boolean
  reserve?: boolean
  editing?: boolean
  run: () => void
}

export function matches(event: Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey'>, key: Key, mac: boolean) {
  const primary = mac ? event.metaKey : event.ctrlKey
  return event.code === key.code && primary === (key.primary ?? true) && !(mac ? event.ctrlKey : event.metaKey) &&
    event.altKey === !!key.alt && event.shiftKey === !!key.shift
}

/** A dialog, a panel or a menu keeps the window's commands from running, except those a menu itself offers. */
function isCovered(id: Shortcut['id']) {
  if (document.querySelector('dialog[open]')) return true
  const covers = [...document.querySelectorAll<HTMLElement>('[data-oa-modal]')]
  return covers.some(cover => !cover.dataset.oaCommands?.split(' ').includes(id))
}

/** One registry per window. Local handlers can consume the event before window dispatch. */
export class Shortcuts {
  private readonly commands = new Map<string, Shortcut>()
  private readonly mac: boolean

  constructor(mac: boolean) {
    this.mac = mac
  }

  register(binding: Shortcut) {
    const key = binding.key
    for (const entry of this.commands.values()) {
      const other = entry.key
      if (binding.id === entry.id || (key.code === other.code && !!key.shift === !!other.shift &&
          !!key.alt === !!other.alt && (key.primary ?? true) === (other.primary ?? true))) {
        throw new Error('Duplicate shortcut ' + binding.id)
      }
    }
    this.commands.set(binding.id, binding)
    return () => { if (this.commands.get(binding.id) === binding) this.commands.delete(binding.id) }
  }

  private find(event: KeyboardEvent) {
    for (const command of this.commands.values()) {
      if (matches(event, command.key, this.mac)) return command
    }
  }

  dispatch(event: KeyboardEvent, editing: boolean, modal = false) {
    const command = this.find(event)
    if (command) this.run(command, event, editing, modal)
  }

  private run(command: Shortcut, event: KeyboardEvent, editing: boolean, modal: boolean) {
    if (event.defaultPrevented) return
    const blocked = modal || event.isComposing || event.keyCode === 229 || (editing && !command.editing)
    if (blocked && !command.reserve) return
    event.preventDefault()
    if (!blocked && (!event.repeat || command.repeat)) command.run()
  }

  listen() {
    // A reserved browser command must be cancelled even if an editor stops propagation.
    const handle = (capture: boolean) => (event: KeyboardEvent) => {
      const command = this.find(event)
      if (!command || !!command.reserve !== capture) return
      const target = event.composedPath()[0]
      const editing = target instanceof HTMLElement &&
        (target.isContentEditable || target.matches('textarea,input,select,[role=textbox]'))
      this.run(command, event, editing, isCovered(command.id))
    }
    const reserved = handle(true)
    const ordinary = handle(false)
    window.addEventListener('keydown', reserved, { capture: true })
    window.addEventListener('keydown', ordinary)
    return () => {
      window.removeEventListener('keydown', reserved, { capture: true })
      window.removeEventListener('keydown', ordinary)
    }
  }
}
