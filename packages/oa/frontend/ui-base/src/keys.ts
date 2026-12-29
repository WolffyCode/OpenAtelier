/** Physical key binding. System editing and IME input win over window commands. */
export type Key = { code: string; shift?: boolean; alt?: boolean; primary?: boolean }
export type Shortcut = {
  id: `oa:${string}`
  key: Key
  repeat?: boolean
  editing?: boolean
  run: () => void
}

export function matches(event: Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey'>, key: Key, mac: boolean) {
  const primary = mac ? event.metaKey : event.ctrlKey
  return event.code === key.code && primary === (key.primary ?? true) && !(mac ? event.ctrlKey : event.metaKey) &&
    event.altKey === !!key.alt && event.shiftKey === !!key.shift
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

  dispatch(event: KeyboardEvent, editing: boolean) {
    if (event.isComposing || event.defaultPrevented || event.keyCode === 229) return
    for (const command of this.commands.values()) {
      if (!matches(event, command.key, this.mac) || (editing && !command.editing)) continue
      event.preventDefault()
      if (!event.repeat || command.repeat) command.run()
      return
    }
  }

  listen() {
    const handle = (event: KeyboardEvent) => {
      if (document.querySelector('dialog[open], [data-oa-modal]')) return
      const target = event.composedPath()[0]
      const editing = target instanceof HTMLElement &&
        (target.isContentEditable || target.matches('textarea,input,select,[role=textbox]'))
      this.dispatch(event, editing)
    }
    window.addEventListener('keydown', handle)
    return () => window.removeEventListener('keydown', handle)
  }
}
