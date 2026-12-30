/** Rows for where React may be missing: a page or the panel that could not be drawn, and what shows without a panel. */
import { element } from '@openatelier/frontend-ui-base'

export function settingGroup(...rows: HTMLElement[]) {
  return element('section', 'oa-setting-group', element('ul', 'oa-setting-rows', ...rows))
}

/** A name, what is said under it and the buttons at its end. */
export function settingLine({ name, description, control }: { name: string; description: string; control: HTMLElement[] }) {
  return element('li', 'oa-setting', element('div', 'oa-setting-copy', element('b', '', name), element('p', 'oa-setting-description', description)),
    element('div', 'oa-setting-control', ...control))
}

export function settingButton(label: string) {
  const node = element('button', 'oa-setting-button', label)
  node.type = 'button'
  return node
}
