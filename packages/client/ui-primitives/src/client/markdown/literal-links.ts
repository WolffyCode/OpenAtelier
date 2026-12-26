/** Finds the addresses and file positions that prose, inline code and command output spell out without link syntax. */
import { isAbsoluteWorkspacePath } from '@deepseek-ai/dsh-util-workspace-path'

/** A place in a text that leads somewhere, exactly as spelled: a path is never percent-decoded. */
export type LiteralLink =
  | { readonly start: number; readonly end: number; readonly kind: 'url'; readonly href: string }
  | { readonly start: number; readonly end: number; readonly kind: 'file'; readonly path: string; readonly line?: number }

const PROSE_NAME
  = /(?<![\p{L}\p{N}_.@%+:/\\-])(?:[\p{L}\p{N}_@%+.-]+[/\\])*[\p{L}\p{N}_@%+.-]+(?:[:][1-9]\d*(?::\d+)?)?(?![\p{L}\p{N}_@%+:/\\-])/gu
const EXTENSIONS = new Set([
  'astro', 'bash', 'c', 'cc', 'cjs', 'cpp', 'cs', 'css', 'csv', 'cts', 'cxx', 'env', 'fish', 'go', 'gql', 'gradle', 'graphql',
  'h', 'hpp', 'htm', 'html', 'ini', 'java', 'js', 'json', 'jsonc', 'jsx', 'kt', 'kts', 'less', 'lock', 'lua', 'md', 'mdx',
  'mjs', 'mts', 'php', 'proto', 'py', 'rb', 'rs', 'sass', 'scss', 'sh', 'sql', 'svelte', 'swift', 'toml', 'ts', 'tsx',
  'txt', 'vue', 'xml', 'yaml', 'yml', 'zsh',
])

function proseFiles(word: string, at: number): LiteralLink[] {
  if (word.includes('://') || word.includes('?') || word.includes('@')) return []
  return [...word.matchAll(PROSE_NAME)].flatMap((match): LiteralLink[] => {
    const token = match[0].replace(/\.+$/u, '')
    const [path = '', digits] = token.split(':')
    const line = digits === undefined ? undefined : Number(digits)
    const segments = path.split(/[/\\]/u)
    const extension = /\.([a-z]+)$/iu.exec(path)?.[1]?.toLowerCase()
    if (!/[a-z]/iu.test(path) || segments.includes('..') || (line !== undefined && !Number.isSafeInteger(line))) return []
    if (!EXTENSIONS.has(extension ?? '') && segments.length < 3 && !(line && segments.length > 1)) return []
    const start = at + match.index
    return [{ kind: 'file', start, end: start + token.length, path, ...line === undefined ? {} : { line } }]
  })
}

const OPENING = '("\'`\\[（「“，：'
const URL_LITERAL = /https?:\/\/[^\s<>"'`，。；、）」”]+/giu
// A development server named by loopback name or IPv4 address and port; the scheme it leaves out is HTTP.
const SERVER = new RegExp(`(?<=^|[${OPENING}])(?:localhost|(?:\\d{1,3}\\.){3}\\d{1,3}):\\d{1,5}(?![\\w@-]|[.:]\\w)(?:/[^\\s<>"'\`，。；、）」”]*)?`, 'giu')
const LOCATION = new RegExp(`(?<=^|[${OPENING}])((?:[a-z]:)?[\\p{L}\\p{N}_.@%+/\\\\-]+\\.[\\w-]+):(\\d+)(?::\\d+)?(?=$|["'\`\\]),:;。，；、）」”])`, 'giu')
const FILE_NAME
  = /^(?:\.{0,2}\/(?!\/)|[\p{L}\p{N}_@.-]+\/)[^\s:<>*?]+$|^[\p{L}\p{N}_-]+\.(?:tsx?|jsx?|py|go|rs|java|json|md|pdf|png|jpe?g|svg|webp)$/iu
/** Ends a word that a path containing spaces cannot continue after. */
const ENDS_PATH = /(?:[,;:!?)\]}"'`，。；：、）」”]|:\d+)$/u
const SENTENCE_END = new Set('.,:;!?]}')

/** An address without the punctuation of the sentence around it. */
function addressOf(literal: string): string {
  const closesParenthesis = !literal.includes('(')
  let end = literal.length
  while (SENTENCE_END.has(literal.charAt(end - 1)) || (closesParenthesis && literal.charAt(end - 1) === ')')) end -= 1
  return literal.slice(0, end)
}

function urlLinks(word: string, at: number, literal: RegExp, scheme: string): LiteralLink[] {
  return [...word.matchAll(literal)].flatMap((match): LiteralLink[] => {
    const text = addressOf(match[0])
    const href = scheme + text
    // An address that carries credentials shows another host first than the one it leads to.
    if (!URL.canParse(href) || new URL(href).username !== '') return []
    const start = at + match.index
    return [{ start, end: start + text.length, kind: 'url', href }]
  })
}

function fileLinks(word: string, at: number, isContinuation: boolean): LiteralLink[] {
  return [...word.matchAll(LOCATION)].flatMap((match): LiteralLink[] => {
    const [token, path = '', digits] = match
    const line = Number(digits)
    // Without a separator it may be a host and port, and `//` may start one.
    const isPath = /[/\\]/u.test(path) && !path.startsWith('//')
    const isCut = isContinuation && match.index === 0 && !isAbsoluteWorkspacePath(path)
    if (!isPath || isCut || !Number.isSafeInteger(line) || line < 1) return []
    const start = at + match.index
    return [{ start, end: start + token.length, kind: 'file', path, line }]
  })
}

/**
 * Find what a line of text names. Only a complete name is a link: the rest of a path broken by a space, which would
 * name another file, is left alone, and so is everything after it that may still belong to it.
 * @param text - literal text.
 * @param prose - include unquoted paths for an owner that checks file existence.
 * @returns the links in order, without overlaps.
 */
export function literalLinks(text: string, prose = false): readonly LiteralLink[] {
  if (!prose && !text.includes(':')) return []
  const links: LiteralLink[] = []
  // What an earlier word left open: `next` for one that may go on in the next word, `rest` for a rooted or quoted one.
  let open: 'next' | 'rest' | undefined
  let end = 0
  for (const match of text.matchAll(/\S+/gu)) {
    const [word] = match
    if (text.slice(end, match.index).includes('\n')) open = undefined
    end = match.index + word.length
    const servers = word.includes('://') ? urlLinks(word, match.index, URL_LITERAL, '') : urlLinks(word, match.index, SERVER, 'http://')
    if (servers.length > 0) links.push(...servers)
    else if (prose) links.push(...proseFiles(word, match.index))
    else if (!word.includes('://')) links.push(...fileLinks(word, match.index, open !== undefined))
    const isRooted = /^["'`([]*(?:\.{0,2}[/\\]|~\/|[a-z]:[/\\])[^/\\]/iu.test(word)
    const isQuoteOpened = /^[([]*(["'`])(?!.*\1)/u.test(word)
    if (word.includes('://') || (!isQuoteOpened && ENDS_PATH.test(word))) open = undefined
    else if (isRooted || isQuoteOpened) open = 'rest'
    else if (open !== 'rest') open = /[/\\]/u.test(word) && /\p{L}/u.test(word) ? 'next' : undefined
  }
  return links
}

/**
 * Whether a complete inline code token names a file on its own, without a line.
 * @param text - the token.
 * @returns true for a path or for a name with a known file extension.
 */
export function isFileName(text: string): boolean {
  return FILE_NAME.test(text)
}
