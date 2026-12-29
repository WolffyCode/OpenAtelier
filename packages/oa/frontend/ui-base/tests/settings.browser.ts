import { menu as openMenu } from '../src/index.ts'
import { element, installStyle, popupStyle, settingNumber, settingRow, settingSelect, settingsStyle, settingSwitch, theme } from '../src/index.ts'

/** Browser fixture for keyboard traversal, menu placement and controlled updates. */
export function mount() {
  const remove = installStyle(theme + popupStyle + settingsStyle)
  const log: (string | number | boolean)[] = []
  const record = (value: string | number | boolean) => log.push(value)
  const fonts = ['Monaco', 'Menlo', 'Courier', 'Courier New']
  const font = settingSelect({ value: fonts[0]!, onChange: record,
    items: fonts.map((value, i) => ({ value, label: value, disabled: i === 2 })) })
  const size = settingNumber({ min: 8, max: 32, value: 12, unit: 'px', onChange: record })
  const toggle = settingSwitch({ value: false, onChange: record })
  const count = settingNumber({ min: 0, max: 50000, value: 10000, unit: '行', onChange: record })
  const groups = Array.from({ length: 36 }, (_, i) => ({ value: i, label: '分组 ' + (i + 1) }))
  const group = settingSelect({ items: groups, value: 29, onChange: record })
  const rows = [
    settingRow({ label: '字体', control: font, defaultValue: 'Monaco' }),
    settingRow({ label: '字号', control: size, defaultValue: 12 }),
    settingRow({ label: '自动换行', description: '一行放不下时在下一行继续显示', control: toggle, defaultValue: false }),
    settingRow({ label: '保留历史', control: count, defaultValue: 10000 }),
    settingRow({ label: '默认分组', control: group, defaultValue: 29 }),
  ]
  const card = element('section', '', ...rows.map(row => row.element))
  card.style.cssText = 'border-radius:12px;overflow:hidden;border:1px solid var(--oa-alias-border-l1)'
  const title = element('h1', '', '编辑器')
  title.style.cssText = 'margin:0 0 32px;font:600 24px/32px var(--oa-font-family-text);letter-spacing:-.025em'
  document.body.style.cssText = 'margin:0;padding:24px 32px 40px;background:var(--oa-alias-bg-layer-1);color:var(--oa-alias-label-primary)'
  document.body.append(title, card)
  return { log, size, font, toggle, group, dispose() {
    for (const row of rows) row.dispose()
    title.remove()
    card.remove()
    remove()
  } }
}

/** Run in a blank browser viewport, e.g. 890 by 456. Throws on the first failed interaction. */
export function verify() {
  const view = mount()
  function expect(actual: unknown, expected: unknown) {
    if (actual !== expected) throw new Error(`Expected ${String(expected)}, got ${String(actual)}`)
  }
  function key(name: string) {
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }))
  }
  function focused() { return document.activeElement?.textContent }
  const { font, size, toggle, group } = view
  const input = size.field as HTMLInputElement
  const menu = () => document.querySelector<HTMLElement>('[role=menu]')!
  try {
    const variable = '--oa-alias-label-tertiary'
    document.body.style.setProperty(variable, '#123456')
    const close = openMenu({ x: 12, y: 12, items: [{ label: 'Unavailable', disabled: true }] })
    expect(getComputedStyle(menu().querySelector('button:disabled')!).color, 'rgb(18, 52, 86)')
    close()
    font.field.focus()
    key('ArrowDown')
    expect(focused(), 'Monaco')
    expect(getComputedStyle(menu().querySelector('button:disabled')!).color, 'rgb(18, 52, 86)')
    document.body.style.removeProperty(variable)
    // Keys that pick a word in an input method are not the menu's.
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', isComposing: true, bubbles: true }))
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 229, bubbles: true }))
    expect(focused(), 'Monaco')
    key('ArrowDown')
    key('ArrowDown')
    expect(focused(), 'Courier New')
    key('Escape')
    expect(document.activeElement, font.field)
    font.field.click()
    const blank = document.querySelector('h1')!
    const allowDefault = blank.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }))
    if (allowDefault) font.field.blur()
    blank.click()
    expect(document.activeElement, font.field)
    key('ArrowDown')
    expect(menu().isConnected, true)
    expect(input.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true })), true)
    input.focus()
    expect(document.activeElement, input)
    expect(font.value, 'Monaco')
    font.field.click()
    key('ArrowDown')
    ;(document.activeElement as HTMLElement).click()
    expect(font.value, 'Menlo')
    input.focus()
    input.value = '20'
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }))
    expect(size.value, 12)
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 229, bubbles: true }))
    expect(size.value, 12)
    key('Escape')
    expect(input.value, '12')
    input.value = '100'
    key('Enter')
    expect(size.value, 32)
    input.value = '1'
    input.blur()
    expect(size.value, 8)
    const [minus, plus] = size.element.querySelectorAll('button')
    expect(minus!.disabled, true)
    plus!.click()
    expect(size.value, 9)
    toggle.field.focus()
    key('ArrowRight')
    expect(toggle.field.getAttribute('aria-checked'), 'true')
    group.field.focus()
    key('ArrowUp')
    expect(focused(), '分组 30')
    expect(menu().scrollHeight > menu().clientHeight, true)
    expect(menu().scrollTop > 0, true)
    expect(menu().getBoundingClientRect().bottom < group.field.getBoundingClientRect().top, true)
    key('End')
    expect(focused(), '分组 36')
    key('ArrowDown')
    expect(focused(), '分组 1')
    key('Tab')
    expect(menu(), null)
    const resets = document.querySelectorAll<HTMLButtonElement>('.oa-setting-reset:not([hidden])')
    expect(resets.length, 3)
    for (const reset of resets) reset.click()
    expect(view.log.slice(-3).join(','), 'Monaco,12,false')
    expect(font.value, 'Monaco')
    expect(size.value, 12)
    expect(toggle.value, false)
    const changes = view.log.length
    size.setValue(16)
    expect(view.log.length, changes)
    expect(input.value, '16')
    const written: number[] = []
    const bounded = settingNumber({ value: 0, min: 0, max: 7, step: 3, onChange: n => written.push(n) })
    const numeric = bounded.field as HTMLInputElement
    document.body.append(bounded.element)
    numeric.focus()
    numeric.value = '99'
    key('Enter')
    expect(numeric.validity.valid, true)
    expect(numeric.value, '6')
    numeric.blur()
    expect(written.join(','), '6')
    expect(bounded.element.querySelectorAll('button')[1]!.disabled, true)
    bounded.dispose()
    bounded.element.remove()
    font.field.click()
  } finally {
    view.dispose()
  }
  expect(menu(), null)
}
