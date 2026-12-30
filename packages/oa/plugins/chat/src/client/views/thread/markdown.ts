import { parseMarkdown } from '@openatelier/frontend-ui-base'
import { element } from '../elements.ts'
import { fenced } from './details/code.ts'
import { tableView } from './details/table.ts'
import { copySelection, semanticText } from './details/selection.ts'
import { setText } from './details/fold.ts'
import { codeTarget, link, linkTarget } from './details/links.ts'
import { replyPicture } from './details/pictures.ts'
import type { RowContext } from './details/types.ts'

type Token = ReturnType<typeof parseMarkdown>[number]
interface Block {
  source: string
  targets: string
  node: HTMLElement
  code?: ReturnType<typeof fenced>
  language?: string
  pictures: HTMLElement[]
}
/** What drawing a block needs besides its tokens. */
interface Place {
  context?: RowContext | undefined
  row?: string | undefined
  /** Those of the block as it was. A picture stays while the text beside it still arrives. */
  held: HTMLElement[]
  pictures: HTMLElement[]
}
const drawn = new WeakMap<HTMLElement, Block[]>()

/** Only these tags can turn into elements. No token contributes markup or arbitrary attributes. */
const tags = new Set(['p', 'blockquote', 'ul', 'ol', 'li', 'strong', 'em', 's', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'table', 'thead', 'tbody', 'tr', 'th', 'td'])

function picture(token: Token, place: Place) {
  const made = replyPicture(token.attrGet('src')!, token.content, place.context, place.row)
  if (!made) return token.content
  const index = place.held.findIndex(node => node.dataset.source === made.dataset.source)
  const node = index < 0 ? made : place.held.splice(index, 1)[0]!
  place.pictures.push(node)
  return node
}

function content(tokens: Token[], root: HTMLElement, place: Place) {
  const { context } = place
  let target = root
  for (const token of tokens) {
    if (token.hidden) continue
    if (token.type === 'inline') content(token.children ?? [], target, place)
    else if (token.type === 'text') target.append(token.content)
    else if (token.type === 'softbreak' || token.type === 'hardbreak') target.append('\n')
    else if (token.type === 'code_inline') {
      const code = element('code', '', token.content)
      // Inside a link the link says where it leads.
      const file = target.closest('.detail-link') ? undefined : link(codeTarget(token.content), context)
      if (file?.localName === 'a') file.append(code)
      target.append(file?.localName === 'a' ? file : code)
    } else if (token.type === 'link_open') {
      const node = link(linkTarget(token.attrGet('href')!), context)
      target.append(node)
      target = node
    } else if (token.type === 'link_close') target = target.parentElement!
    else if (token.type === 'image') target.append(target.closest('.detail-link') ? token.content : picture(token, place))
    else if (token.type === 'hr') target.append(element('hr', ''))
    else if (token.type === 'fence' || token.type === 'code_block') {
      const box = fenced(token.info.trim())
      box.update(token.content)
      target.append(box.node)
    } else if (tags.has(token.tag)) {
      if (token.nesting === -1) target = target.parentElement!
      else {
        const node = document.createElement(token.tag)
        if (token.tag === 'td' || token.tag === 'th') {
          const align = /^text-align:(left|center|right)$/.exec(token.attrGet('style') ?? '')
          if (align) node.dataset.align = align[1]
        }
        if (token.tag === 'ol') {
          const start = token.attrGet('start')
          if (start) node.setAttribute('start', start)
        }
        target.append(node)
        target = node
      }
    }
  }
}

/** Where the links and images of a block lead. The same text means another thing once `[1]: address` arrives below it. */
function targetsOf(tokens: Token[]) {
  return tokens.flatMap(({ children }) => children ?? []).filter(({ type }) => type === 'link_open' || type === 'image')
    .map(token => token.type + ' ' + (token.attrGet('href') ?? token.attrGet('src'))).join('\n')
}

function block(tokens: Token[], source: string, old?: Block, context?: RowContext, row?: string): Omit<Block, 'targets'> {
  const first = tokens[0]!
  if (first.type === 'fence' || first.type === 'code_block') {
    const language = first.info.trim()
    const code = old?.code && old.language === language ? old.code : fenced(language)
    code.update(first.content)
    return { source, node: code.node, code, language, pictures: [] }
  }
  const container = element('div', '')
  const pictures: HTMLElement[] = []
  content(tokens, container, { context, row, held: old?.pictures.slice() ?? [], pictures })
  const node = container.firstElementChild as HTMLElement
  if (node.localName === 'table') return { node: tableView(node, semanticText), source, pictures }
  if (old?.node.localName === 'p' && node.localName === 'p' && old.node.childNodes.length === 1 &&
      old.node.firstChild instanceof Text && node.childNodes.length === 1 && node.firstChild instanceof Text) {
    setText(old.node.firstChild, node.firstChild.data)
    return { node: old.node, source, pictures }
  }
  return { node, source, pictures }
}

export function markdown(text: string, context?: RowContext, row?: string) {
  const body = element('div', 'markdown')
  body.oncopy = copySelection
  patchMarkdown(body, text, context, row)
  return body
}

/** Compare original top-level source ranges. Never serialize the DOM or disturb an unchanged block. */
export function patchMarkdown(body: HTMLElement, text: string, context?: RowContext, row?: string) {
  const before = drawn.get(body) ?? []
  const blocks: Block[] = []
  const tokens = parseMarkdown(text)
  const lines = text.split(/\r\n?|\n/)
  for (let i = 0; i < tokens.length;) {
    const token = tokens[i]!
    const start = i++
    if (!token.map || token.level || token.nesting < 0) continue
    if (token.nesting > 0) {
      while (i < tokens.length && tokens[i]!.level) i++
      i++
    }
    const source = lines.slice(...token.map).join('\n')
    const old = before[blocks.length]
    const own = tokens.slice(start, i)
    const targets = source.includes('[') ? targetsOf(own) : ''
    const isSame = old && source === old.source && targets === old.targets
    const next = isSame ? old : { ...block(own, source, old, context, row), targets }
    if (!old) body.append(next.node)
    else if (old.node !== next.node) old.node.replaceWith(next.node)
    blocks.push(next)
  }
  for (let i = blocks.length; i < before.length; i++) before[i]!.node.remove()
  drawn.set(body, blocks)
}
