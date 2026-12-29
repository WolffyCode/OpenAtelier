import { copy, element } from '../elements.ts'

/** Parse text only. Raw HTML, URLs and images never create active browser content. */
export function inline(text: string, target: HTMLElement) {
  let start = 0
  for (const match of text.matchAll(/\x60([^\x60\n]+)\x60|\*\*([^*\n]+)\*\*|\*([^*\n]+)\*/g)) {
    target.append(text.slice(start, match.index))
    const [, code, bold, italic] = match
    if (code) target.append(element('code', '', code))
    if (bold) target.append(element('strong', '', bold))
    if (italic) target.append(element('em', '', italic))
    start = match.index + match[0].length
  }
  target.append(text.slice(start))
}

function codeBlock(language: string, text: string) {
  const pre = element('pre', '')
  if (language === 'css') {
    let offset = 0
    for (const token of text.matchAll(/(\.[\w-]+)|([\w-]+)(?=\s*:)|(#[a-f0-9]{3,8})/gi)) {
      const style = token[1] ? 'selector' : token[2] ? 'property' : 'value'
      pre.append(text.slice(offset, token.index), element('span', style, token[0]))
      offset = token.index + token[0].length
    }
    pre.append(text.slice(offset))
  } else pre.textContent = text
  return element('div', 'block', element('div', 'banner', language, copy(text)), pre)
}

export function markdown(text: string) {
  const body = element('div', 'markdown')
  const lines = text.split(/\r?\n/)
  let list: HTMLUListElement | HTMLOListElement | undefined
  let paragraph: HTMLElement | undefined
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const fence = /^\s*(?:\x60{3}|~~~)(.*)$/.exec(line)
    const bullet = /^\s*([-*+]|\d+\.)\s+(.*)/.exec(line)
    const heading = /^(#{1,3})\s+(.*)/.exec(line)
    if (!bullet) list = undefined
    if (fence || bullet || heading || !line.trim()) paragraph = undefined
    if (fence) {
      const start = ++i
      const marker = line.trimStart().slice(0, 3)
      while (i < lines.length && lines[i]!.trim() !== marker) i++
      body.append(codeBlock(fence[1]!.trim(), lines.slice(start, i).join('\n')))
    } else if (bullet) {
      const type = bullet[1]!.endsWith('.') ? 'ol' : 'ul'
      if (list?.localName !== type) {
        list = element(type, '')
        body.append(list)
      }
      const item = element('li', '')
      inline(bullet[2]!, item)
      list.append(item)
    } else if (heading) {
      const title = element('h3', '')
      inline(heading[2]!, title)
      body.append(title)
    } else if (line.trim()) {
      if (!paragraph) {
        paragraph = element('p', '')
        body.append(paragraph)
      } else paragraph.append('\n')
      inline(line, paragraph)
    }
  }
  return body
}
