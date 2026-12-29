import { pluginIcon, type PluginRecord } from '@openatelier/contracts-plugin'
import { element as el, icon, paletteVar } from '@openatelier/frontend-ui-base'
import { issue, verbs, type PluginSettings, type Request } from './plugin-settings.ts'

export type PluginControls = {
  model: PluginSettings
  retry(id: string): void
  failed(id: string): boolean
  count(id: string): number
  settings(id: string): (() => void) | undefined
  submit(event: Event, item: PluginRecord, request: Request): void
}

export function pluginButton(label: string, run: (event: MouseEvent) => void, css = 'oa-parts-button') {
  const node = el('button', css, label)
  node.type = 'button'
  node.onclick = run
  node.setAttribute('aria-label', label)
  return node
}

export function pluginTint(node: HTMLElement, item: PluginRecord) {
  node.style.setProperty('--oa-plugin-color', paletteVar(pluginIcon(item.manifest).color))
}

/** V2 icon tiles retain the same 24-unit drawing at every size. */
export function tile(item: PluginRecord, size: 48 | 56 | 72) {
  const glyph = icon(pluginIcon(item.manifest).glyph, 24)
  glyph.classList.add('oa-pluginIcon-glyph')
  const box = el('span', 'oa-pluginIcon-tile', glyph)
  box.dataset.oaPluginTile = ''
  box.style.setProperty('--oa-plugin-glyph-scale', String(size / 48))
  box.style.width = box.style.height = size + 'px'
  box.style.borderRadius = Math.round(size * .27) + 'px'
  return box
}

export function problem(controls: PluginControls, item: PluginRecord) {
  if (item.enabled && controls.failed(item.manifest.id)) return '界面加载失败'
  return issue(item)
}

export function blocked(controls: PluginControls) {
  return controls.model.readOnly || !controls.model.available || !!controls.model.pending || controls.model.checking
}

export function toggle(controls: PluginControls, item: PluginRecord) {
  const action = item.enabled ? 'disable' : 'enable'
  const node = pluginButton(item.manifest.name, event => controls.submit(event, item, { job: action }), 'oa-parts-switch')
  node.replaceChildren()
  node.setAttribute('role', 'switch')
  node.setAttribute('aria-checked', String(item.enabled))
  node.title = verbs[action] + '「' + item.manifest.name + '」'
  node.disabled = blocked(controls)
  return node
}
export function retryButton(controls: PluginControls, item: PluginRecord) {
  const button = pluginButton('再试一次', (event) => {
    if (item.enabled && controls.failed(item.manifest.id)) controls.retry(item.manifest.id)
    else controls.submit(event, item, { job: 'enable' })
  })
  button.dataset.soft = ''
  button.disabled = blocked(controls)
  return button
}
