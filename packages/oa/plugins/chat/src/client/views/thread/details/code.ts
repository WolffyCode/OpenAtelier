import { textBox } from '../code-box.ts'

/** The fence delimiter's line breaks are not part of a command pasted into a terminal. */
export function fenced(language: string) {
  const box = textBox(language || '代码块')
  box.node.classList.add('block')
  function update(content: string) {
    let end = content.length
    while (end && (content[end - 1] === '\n' || content[end - 1] === '\r')) end--
    box.update(content.slice(0, end))
    box.node.querySelector<HTMLButtonElement>('.copy')!.disabled = !end
  }
  return { node: box.node, update }
}
