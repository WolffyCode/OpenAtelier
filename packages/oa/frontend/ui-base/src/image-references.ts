import MarkdownIt from 'markdown-it'

const parser = new MarkdownIt({ html: false, linkify: true })
// An address without a scheme is as likely the name of a file, such as README.md.
parser.linkify.set({ fuzzyLink: false, fuzzyEmail: false })
// The reader and the check that lets it read must agree on every image, so nothing is encoded or turned down here.
parser.normalizeLink = url => url
parser.validateLink = () => true

/**
 * The blocks of a message. HTML in it stays text. Links and images keep their address as written, whatever it is:
 * check it before it goes on a page.
 */
export function parseMarkdown(markdown: string) {
  return parser.parse(markdown, {})
}

/**
 * Where the images in a message point to, in order and as written, with only Markdown's own escapes resolved.
 * A path is not checked, decoded or resolved, and may be anything at all, including a web address.
 */
export function imageReferences(markdown: string): readonly string[] {
  return parseMarkdown(markdown).flatMap(({ children }) => children ?? [])
    .filter(token => token.type === 'image').map(token => token.attrGet('src')!)
}
