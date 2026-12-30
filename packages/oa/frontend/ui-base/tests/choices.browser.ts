import { choiceButton, element, installStyle, popupStyle, theme, type ChoiceRow } from '../src/index.ts'

const button = element('button')
installStyle(theme + popupStyle)
document.body.append(button)
export const selected: string[] = []
let receive: ((rows: ChoiceRow[]) => void) | undefined
const controller = choiceButton(button, {
  title: '最近使用的目录', placeholder: '搜目录',
  subscribe(update) {
    if (receive) throw new Error('duplicate subscription')
    receive = update
    return () => { receive = undefined }
  },
}, value => selected.push(value))

export function publish(paths: string[]) {
  if (!receive) throw new Error('missing subscription')
  receive(paths.map(value => ({
    value, group: value.slice(0, value.lastIndexOf('/')), label: value.split('/').at(-1)!, icon: 'lucide/folder',
  })))
}

export function hide() {
  controller.hide()
  if (receive) throw new Error('still subscribed')
}

controller.show()
controller.show()
