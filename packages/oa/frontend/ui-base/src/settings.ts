import { element, icon } from './dom.ts'
import { menu } from './popups.ts'

interface Value<T> {
  value: T
  onChange(value: T): void
  disabled?: boolean
}

/** One control can stand alone or supply the editable field of a settings row. */
export interface SettingControl<T> {
  element: HTMLElement
  field: HTMLButtonElement | HTMLInputElement
  readonly value: T
  setValue(value: T): void
  commit(value: T): void
  dispose(): void
}

function control<T>(options: Value<T>, node: HTMLElement, field: SettingControl<T>['field'], render: (value: T) => void,
  dispose = () => {}): SettingControl<T> {
  let value = options.value
  field.disabled = !!options.disabled
  function setValue(next: T) {
    render(next)
    value = next
    node.dispatchEvent(new Event('oa:setting.value'))
  }
  function commit(next: T) {
    if (field.disabled) return
    const changed = next !== value
    setValue(next)
    if (changed) options.onChange(next)
  }
  setValue(value)
  return { element: node, field, get value() { return value }, setValue, commit, dispose }
}

function button(className: string, title: string) {
  const node = element('button', className)
  node.type = 'button'
  node.title = title
  node.setAttribute('aria-label', title)
  return node
}

/** @returns A row with an optional description and a reset action only while modified. */
export function settingRow<T>(options: {
  label: string
  description?: string
  control: SettingControl<T>
  defaultValue: T
}) {
  const { label, description, control: input, defaultValue } = options
  const reset = button('oa-setting-reset', '恢复默认')
  reset.append(icon('general/undo', 14))
  const title = element('div', 'oa-setting-title', element('span', '', label), reset)
  const copy = element('div', 'oa-setting-copy', title)
  input.field.setAttribute('aria-label', label)
  if (description) {
    copy.append(element('div', 'oa-setting-description', description))
    input.field.setAttribute('aria-description', description)
  }
  const row = element('div', 'oa-setting', copy, element('div', 'oa-setting-control', input.element))
  function update() {
    reset.hidden = input.value === defaultValue
    reset.disabled = input.field.disabled
  }
  function restore() {
    input.field.focus()
    input.commit(defaultValue)
  }
  reset.onclick = restore
  let close: (() => void) | undefined
  row.oncontextmenu = (event) => {
    if (reset.hidden || reset.disabled || event.target instanceof HTMLInputElement) return
    event.preventDefault()
    close = menu({ x: event.clientX, y: event.clientY, items: [{ label: '恢复默认', run: restore }] })
  }
  input.element.addEventListener('oa:setting.value', update)
  update()
  return {
    element: row,
    dispose() {
      close?.()
      input.element.removeEventListener('oa:setting.value', update)
      input.dispose()
    },
  }
}

/** @returns A keyboard-operable boolean field. */
export function settingSwitch(options: Value<boolean>) {
  const field = button('oa-setting-switch', '')
  field.setAttribute('role', 'switch')
  const binding = control(options, field, field, value => field.setAttribute('aria-checked', String(value)))
  field.onclick = () => binding.commit(!binding.value)
  field.onkeydown = (event) => {
    if (event.isComposing || event.keyCode === 229) return
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return
    event.preventDefault()
    binding.commit(event.key === 'ArrowRight' || event.key === 'ArrowUp')
  }
  return binding
}

export interface SettingChoice<T> { value: T; label: string; disabled?: boolean }

/** @returns A single-choice button using the shared menu for focus, scrolling and dismissal. */
export function settingSelect<T>(options: Value<T> & { items: readonly SettingChoice<T>[] }) {
  const field = button('oa-setting-select', '')
  const label = element('span')
  field.append(label, icon('general/chevronDown', 14))
  field.setAttribute('aria-haspopup', 'menu')
  field.setAttribute('aria-expanded', 'false')
  let close: (() => void) | undefined
  const binding = control(options, field, field, (value) => {
    close?.()
    const item = options.items.find(choice => choice.value === value)
    if (!item) throw new Error('Unknown setting choice')
    label.textContent = field.title = item.label
  }, () => close?.())
  function open() {
    close = menu({
      button: field,
      isChoice: true,
      items: options.items.map(item => ({ label: item.label, checked: item.value === binding.value,
        disabled: item.disabled, run: () => binding.commit(item.value) })),
      onClose() {
        field.setAttribute('aria-expanded', 'false')
        close = undefined
      },
    })
    field.setAttribute('aria-expanded', 'true')
  }
  field.onclick = () => { if (close) close(); else open() }
  field.onkeydown = (event) => {
    if (event.isComposing || event.keyCode === 229) return
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    open()
  }
  return binding
}

interface Limits {
  min: number
  max?: number
  /** Accuracy of a typed number. */
  step?: number
  /** Change made by the buttons and the arrow keys, a multiple of `step`. Defaults to one step. */
  jump?: number
}

function decimal(value: number) {
  const [base, power] = String(value).split('e')
  const places = (base!.split('.')[1]?.length ?? 0) - Number(power ?? 0)
  return { digits: BigInt(base!.replace('.', '')), places }
}

/** @returns The nearest step inside the interval. Exactly half a step rounds toward the larger value. */
export function numberValue(text: string, previous: number, limits: Limits, direction: -1 | 0 | 1 = 0) {
  const parsed = Number(text)
  const input = text.trim() && Number.isFinite(parsed) ? parsed : previous
  // Work in decimal units: dividing binary 0.15 by 0.1 puts the midpoint just below 1.5.
  const values = [limits.min, limits.step ?? 1, input, limits.jump ?? limits.step ?? 1]
  if (limits.max !== undefined) values.push(limits.max)
  const parts = values.map(decimal)
  const places = Math.max(0, ...parts.map(part => part.places))
  const units = (index: number) => parts[index]!.digits * 10n ** BigInt(places - parts[index]!.places)
  const lower = units(0)
  const step = units(1)
  const offset = units(2) - lower
  let index = (2n * offset + step) / (2n * step) + BigInt(direction) * (units(3) / step)
  if (limits.max !== undefined) {
    const last = (units(4) - lower) / step
    if (index > last) index = last
  }
  return Number(String(lower + (index < 0n ? 0n : index) * step) + 'e-' + places)
}

/** @returns A bounded number field. Enter and blur commit edits; Escape cancels. */
export function settingNumber(options: Value<number> & Limits & { unit?: string }) {
  const field = element('input')
  field.type = 'number'
  field.min = String(options.min)
  if (options.max !== undefined) field.max = String(options.max)
  field.step = String(options.step ?? 1)
  const minus = button('oa-setting-step', '减少')
  const plus = button('oa-setting-step', '增加')
  minus.textContent = '−'
  plus.textContent = '+'
  const unit = element('span', 'oa-setting-unit', options.unit ?? '')
  const node = element('div', 'oa-setting-number', minus, field, unit, plus)
  const binding = control(options, node, field, (value) => {
    field.value = String(value)
    minus.disabled = field.disabled || value <= options.min
    plus.disabled = field.disabled || numberValue(field.value, value, options, 1) === value
    if (options.unit) field.setAttribute('aria-valuetext', value + ' ' + options.unit)
  })
  function commit(direction: -1 | 0 | 1) {
    binding.commit(numberValue(field.value, binding.value, options, direction))
  }
  for (const step of [minus, plus]) {
    step.onmousedown = event => event.preventDefault()
    step.onclick = () => commit(step === minus ? -1 : 1)
  }
  field.onblur = () => commit(0)
  field.onkeydown = (event) => {
    if (event.isComposing || event.keyCode === 229) return
    switch (event.key) {
      case 'ArrowUp': commit(1); break
      case 'ArrowDown': commit(-1); break
      case 'Enter': commit(0); break
      case 'Escape': binding.setValue(binding.value); break
      default: return
    }
    event.preventDefault()
    event.stopPropagation()
  }
  return binding
}
