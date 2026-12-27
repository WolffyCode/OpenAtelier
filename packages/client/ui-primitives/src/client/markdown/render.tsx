/**
 * Direct mdast→React markdown renderer. Replaces the react-markdown /
 * remark-rehype pipeline with one switch over parsed nodes so streaming can
 * cache frozen blocks as React elements; the rendered DOM is pinned
 * byte-for-byte by `tests/fixtures/markdown-dom` and must not drift.
 *
 * External links reject executable and embedded-document protocols; settled
 * local file links use an explicit owner callback. Images additionally require
 * absolute HTTP(S), raw HTML renders as literal text (no HTML enters the
 * DOM), and KaTeX runs without trusted commands. Fragment-only URLs are not
 * absolute, so footnote references and back-references render as plain
 * text rather than in-page links.
 *
 * Merge-extensible node unions fall through the documented default (render
 * nothing) rather than ending in assertNever: grammars registered elsewhere
 * may add node types this renderer has no mapping for.
 */

import type { HTMLAttributes, MouseEvent } from 'react'
import { Fragment, createElement, useCallback, useEffect, useRef, useState } from 'react'
import type { Key, ReactNode } from 'react'
import clsx from 'clsx'
import type * as Md from 'mdast'
import { normalizeUri } from 'micromark-util-sanitize-uri'
import type { CodeToolbarLabels } from '../CodeFrame.tsx'
import { FenceCodeBlock, FenceMathBlock } from './FenceBlocks.tsx'
import { isExplicitFilePath, parseFileLink } from './file-link.ts'
import { isFileName, literalLinks, type LiteralLink } from './literal-links.ts'
import { renderTexToReact } from './katex.tsx'
import type {} from './math.ts'
import { MarkdownTable, type MarkdownTableLabels } from './MarkdownTable.tsx'
import { inlineText } from './plain-text.ts'
import { columnKind, isShortCell, tableChart, type ColumnKind } from './table-data.ts'
import { LinkIconMedium, classifyLinkPath } from '../LinkIcon.tsx'
import { useMarkdownDelegate, type MarkdownOpenFileOptions } from './MarkdownDelegate.tsx'
import { useRemoteImages } from './RemoteImages.tsx'
import { HoverCard } from '../HoverCard.tsx'
import { DraggableImage } from '../DraggableImage.tsx'
import { ImageLightbox } from '../ImageLightbox.tsx'
import { ImagePreview } from '../ImagePreview.tsx'
import type { PositionedBlock } from './incremental.ts'
import css from './MarkdownText.module.css'

/** Copy-button labels forwarded to fence CodeBlocks (this package is cordis-free, so copy arrives via props). */
export interface MarkdownCodeLabels {
  /** Copy-button idle label. */
  copyLabel: string
  /** Copy-button label during the post-copy confirmation window. */
  copiedLabel: string
  /** Shared card controls; omitted for custom toolbar layouts. */
  toolbarLabels?: CodeToolbarLabels | undefined
}

/** Localized chrome for a Markdown document. */
export interface MarkdownLabels {
  code: MarkdownCodeLabels
  footnotes: string
  /** A table's actions; without them a table is only read. */
  table?: MarkdownTableLabels | undefined
}

function sanitizeUrl(url: string): string {
  if (isExplicitFilePath(url)) return ''
  try {
    switch (new URL(url).protocol) {
      case 'javascript:':
      case 'vbscript:':
      case 'data:':
      case 'blob:':
        return ''
      default:
        return url
    }
  } catch {
    // Relative and otherwise unparsable destinations are disallowed alongside
    // disallowed protocols; new URL() has no other failure mode for strings.
    return ''
  }
}

function remoteImageUrl(url: string): string | undefined {
  try {
    const protocol = new URL(url).protocol
    return protocol === 'http:' || protocol === 'https:' ? url : undefined
  } catch {
    // Same single failure mode as above: not an absolute URL.
    return undefined
  }
}

/** Authenticated Host media routes as the Desktop application addresses them. */
const DESKTOP_MEDIA_ROUTES = [
  'dsh-app://app/api/file?', 'dsh-app://app/api/plugin-market/detail-file?', 'dsh-app://app/api/plugin-manager/detail-file?',
]

/** Rewritten images may use Web media protocols or the Desktop application's media routes. */
function vocabularyImageUrl(url: string): string | undefined {
  try {
    const protocol = new URL(url).protocol
    return protocol === 'http:' || protocol === 'https:' || protocol === 'blob:' || protocol === 'data:'
      || DESKTOP_MEDIA_ROUTES.some(route => url.startsWith(route))
      ? url
      : undefined
  } catch {
    // A vocabulary result must be an absolute URL; anything else stays a miss.
    return undefined
  }
}

/**
 * The displayable source for one image destination: absolute HTTP(S) as
 * authored, otherwise the context's local-path vocabulary when it vouches for
 * the destination. Either miss leaves the authored fallback (alt text) to the
 * caller.
 * @param url - The authored markdown destination.
 * @param pathImages - Rewriting vocabulary, when the render pass has one.
 * @param load - The mounted image's load number for rewritten URLs.
 * @returns The displayable image URL, or undefined.
 */
function imageSource(url: string, pathImages: MarkdownPathImages | undefined, load: number): string | undefined {
  const remote = remoteImageUrl(sanitizeUrl(normalizeUri(url)))
  if (remote !== undefined) return remote
  const rewritten = pathImages?.resolve(url)
  const allowed = rewritten === undefined ? undefined : vocabularyImageUrl(rewritten)
  return allowed === undefined ? undefined : freshImageUrl(allowed, load)
}

// A module counter, not useId: useId derives from tree position, so images at
// the same position in two sessions would share a URL.
let imageLoads = 0
const nextImageLoad = (): number => ++imageLoads

/**
 * Tag a Host file-route image URL with its mount's load number. Browsers reuse
 * a same-URL image within one document despite `no-store`, so without the tag
 * a newly rendered image of a rewritten file would show the earlier bytes.
 * @param url - Absolute resolved image URL; URLs outside the `api/file` route stay unchanged.
 * @param load - Number allocated once per mounted image or file link.
 * @returns The URL with a `load` query parameter, or the unchanged URL.
 */
function freshImageUrl(url: string, load: number): string {
  let fresh: URL
  try { fresh = new URL(url) }
  catch { return url } // Only an unparsable owner-supplied URL throws; it is emitted as before.
  if (!fresh.pathname.endsWith('/api/file')) return url
  // Appending preserves the resolver's existing query encoding.
  fresh.search = `${fresh.search === '' ? '?' : `${fresh.search}&`}load=${load}`
  return fresh.href
}

/** Link/image reference targets collected from a document (first definition per identifier wins, as in CommonMark). */
export interface ReferenceTargets {
  /** Link/image definitions keyed by upper-cased identifier. */
  definitions: Map<string, Md.Definition>
  /** Footnote definitions keyed by upper-cased identifier. */
  footnotes: Map<string, Md.FootnoteDefinition>
}

/**
 * Create an empty {@link ReferenceTargets}.
 * @returns Fresh empty maps.
 */
export function createReferenceTargets(): ReferenceTargets {
  return { definitions: new Map(), footnotes: new Map() }
}

/**
 * Record every definition and footnote definition under `nodes` into
 * `targets`, depth-first, keeping the first definition per identifier.
 * @param nodes - Subtrees to walk (top-level blocks or any nested children).
 * @param targets - Accumulator, typically shared across incremental segments.
 */
export function collectReferenceTargets(
  nodes: readonly Md.RootContent[],
  targets: ReferenceTargets,
): void {
  for (const node of nodes) {
    if (node.type === 'definition') {
      const id = node.identifier.toUpperCase()
      if (!targets.definitions.has(id)) targets.definitions.set(id, node)
    } else if (node.type === 'footnoteDefinition') {
      const id = node.identifier.toUpperCase()
      if (!targets.footnotes.has(id)) targets.footnotes.set(id, node)
    }
    if ('children' in node) collectReferenceTargets(node.children, targets)
  }
}

/**
 * Local-path image vocabulary for image destinations: the owner maps an
 * authored destination that fails the remote-URL allowlist (an absolute local
 * file path, for example) to a displayable URL it can vouch for. Absent
 * wherever no such vocabulary exists, authored local destinations keep their
 * documented fallback (the image's alt text). Rewritten destinations must be
 * absolute; the renderer re-checks their protocol before emitting them.
 */
export interface MarkdownPathImages {
  /**
   * Resolve one authored image destination.
   * @param value - The destination exactly as the markdown author wrote it.
   * @returns A displayable absolute URL, or undefined when the destination
   * names no displayable image — it then stays inert alt text. The renderer
   * appends a per-mount `load` query parameter to `api/file` route results.
   */
  resolve(value: string): string | undefined
}

/**
 * File-mention affordance for inline code: the owner resolves an authored
 * token to the file it names, using its own vocabulary of real files — the
 * renderer never guesses at what looks like a path.
 */
export interface MarkdownFileMentions {
  /**
   * Resolve one inline-code token.
   * @param value - The authored token, exactly as written.
   * @returns The opener with its accessible label and full-path title, or
   * undefined when the token names no known file — it then stays inert code.
   */
  resolve(value: string): {
    open: () => void
    contextMenuProps?: Pick<HTMLAttributes<HTMLElement>, 'onContextMenu' | 'onKeyDown' | 'tabIndex'>
    label: string
    title: string
  } | undefined
}

/**
 * One render pass's state: immutable options and targets plus the footnote
 * numbering accumulated in document order while references render.
 */
export interface MarkdownRenderContext {
  /** Streaming arm: fences highlight incrementally as they grow; TeX (including ```math fences) stays literal until the settled pass. */
  readonly streaming: boolean
  /** Localized fence copy-button labels. */
  readonly labels: MarkdownLabels
  /** Inline-code file mentions; absent wherever no opener vocabulary exists. */
  readonly fileMentions: MarkdownFileMentions | undefined
  /** Local-path image vocabulary; absent wherever no rewriting owner exists. */
  readonly pathImages: MarkdownPathImages | undefined
  /** Raw HTML renders nothing instead of literal text. */
  readonly omitHtml: boolean
  /** A single line ending in text starts a new line instead of reading as a space. */
  readonly keepLineBreaks: boolean
  /** Inside an anchor's children: interactive mentions must not nest there. */
  readonly inLink?: boolean
  /** Reference targets visible to this pass. */
  readonly targets: ReferenceTargets
  /** Footnote identifiers in first-reference order; a footnote's number is its 1-based index here. */
  readonly footnoteOrder: string[]
  /** References rendered per identifier; drives the section's back-reference count. */
  readonly footnoteCounts: Map<string, number>
}

/**
 * Render top-level blocks. Nodes that render nothing (definitions, unmapped
 * types) are dropped rather than kept as null placeholders, matching the
 * replaced pipeline's child lists so separator newlines land identically.
 * @param blocks - Blocks with their stream-stable render keys.
 * @param context - The pass state; footnote numbering mutates in document order.
 * @returns One React node per rendered block.
 */
export function renderBlocks(
  blocks: readonly PositionedBlock[],
  context: MarkdownRenderContext,
): ReactNode[] {
  return blocks
    .map(block => renderNode(block.node, block.key, context))
    .filter(element => element !== null)
}

/**
 * Interleave the newline text nodes the replaced pipeline emitted between
 * block-level children. They are invisible between elements but coalesce
 * into adjacent literal raw-HTML text, where the DOM parity fixtures pin
 * them.
 * @param elements - Rendered block children with empty renders already dropped.
 * @param edges - Also emit the leading and trailing newline (hast's loose wrap).
 * @returns The interleaved children.
 */
export function wrapBlockChildren(elements: readonly ReactNode[], edges: boolean): ReactNode[] {
  const wrapped: ReactNode[] = []
  for (const element of elements) {
    if (edges || wrapped.length > 0) wrapped.push('\n')
    wrapped.push(element)
  }
  if (edges && elements.length > 0) wrapped.push('\n')
  return wrapped
}

/**
 * A block child rendered for a parent that must tell paragraphs apart from
 * other blocks (list items unwrap them when tight; footnote bodies receive
 * their back-references inside the trailing paragraph).
 */
type BlockEntry = { paragraph: ReactNode[] } | { element: ReactNode }

/** Render container children into {@link BlockEntry} values, dropping empty renders. */
function renderBlockEntries(
  blocks: readonly Md.RootContent[],
  context: MarkdownRenderContext,
): BlockEntry[] {
  const entries: BlockEntry[] = []
  for (const [index, block] of blocks.entries()) {
    if (block.type === 'paragraph') {
      entries.push({ paragraph: renderChildren(block.children, context) })
    } else {
      const element = renderNode(block, index, context)
      if (element !== null) entries.push({ element })
    }
  }
  return entries
}

function renderChildren(
  nodes: readonly Md.RootContent[],
  context: MarkdownRenderContext,
): ReactNode[] {
  return nodes.map((node, index) => renderNode(node, index, context))
}

function textRun(text: string, context: MarkdownRenderContext): ReactNode {
  return context.inLink || context.streaming ? text : linkedText(text)
}

/** The replaced pipeline emitted a newline text node after each <br>. */
function lineBreak(key: Key): ReactNode {
  return <Fragment key={key}><br />{'\n'}</Fragment>
}

/** Text whose line endings show. A hard break is a node of its own, so none is counted twice. */
function textLines(text: string, key: Key, context: MarkdownRenderContext): ReactNode {
  const lines = text.split(/\r?\n|\r/u)
  if (lines.length === 1) return textRun(text, context)
  return <Fragment key={key}>
    {lines.map((line, index) => <Fragment key={index}>{index > 0 && lineBreak('break')}{textRun(line, context)}</Fragment>)}
  </Fragment>
}

function renderNode(node: Md.RootContent, key: Key, context: MarkdownRenderContext): ReactNode {
  switch (node.type) {
    case 'text':
      return context.keepLineBreaks ? textLines(node.value, key, context) : textRun(node.value, context)
    case 'paragraph':
      return <p key={key} className={css.paragraph}>{renderChildren(node.children, context)}</p>
    case 'heading':
      return createElement(`h${node.depth}`, { key }, ...renderChildren(node.children, context))
    case 'blockquote':
      return (
        <blockquote key={key}>
          {wrapBlockChildren(
            renderChildren(node.children, context).filter(child => child !== null),
            true,
          )}
        </blockquote>
      )
    case 'thematicBreak':
      return <hr key={key} />
    case 'break':
      return lineBreak(key)
    case 'strong':
      return <strong key={key}>{renderChildren(node.children, context)}</strong>
    case 'emphasis':
      return <em key={key}>{renderChildren(node.children, context)}</em>
    case 'delete':
      return <del key={key}>{renderChildren(node.children, context)}</del>
    case 'inlineCode': {
      // Parity with mdast-util-to-hast: inline code renders line endings as spaces.
      const value = node.value.replace(/\r?\n|\r/g, ' ')
      // An inline-code token that is entirely an absolute HTTP(S) URL keeps
      // its code chrome and gains the same safe external anchor as a link;
      // commands, partial URLs, and other schemes stay inert. The value is
      // authored text, not a parsed destination, so no normalizeUri: port,
      // path, and query render unchanged.
      const href = inlineCodeHttpUrl(value)
      if (href !== undefined) return <code key={key}>{renderSafeLink(href, [breakable(value)], 'link')}</code>
      // A token the owner's file-mention vocabulary recognizes opens that
      // file; the resolver, not this renderer, decides what names a file.
      // Inside an anchor the token stays inert — a button cannot nest there.
      const mention = context.inLink === true ? undefined : context.fileMentions?.resolve(value)
      if (mention !== undefined) {
        return (
          <code key={key}>
            <button
              type="button"
              className={css.fileMention}
              title={mention.title}
              aria-label={mention.label}
              onClick={mention.open}
              {...mention.contextMenuProps}
            >
              <LinkIconMedium kind={classifyLinkPath(value)} className={css.linkIcon} />
              {breakable(value)}
            </button>
          </code>
        )
      }
      return <code key={key}>{context.inLink || context.streaming ? breakable(value) : linkedText(value, true)}</code>
    }
    case 'html':
      // No HTML parser enters the pipeline: raw HTML is literal text, or nothing where the owner omits it.
      return context.omitHtml ? null : node.value
    case 'code':
      return renderCode(node, key, context)
    case 'math':
      return <Fragment key={key}>{renderTexToReact(node.value, true)}</Fragment>
    case 'inlineMath':
      return <Fragment key={key}>{renderTexToReact(node.value, false)}</Fragment>
    case 'list':
      return renderList(node, key, context)
    case 'listItem':
      // Reachable only in hand-built trees: the grammar emits items inside lists.
      return renderListItem(node, listItemLoose(node), key, context)
    case 'table':
      return renderTable(node, key, context)
    case 'link':
      return renderAnchor(
        node.url, renderChildren(node.children, { ...context, inLink: true }), key,
        !anchorWrapsOnlyImages(node.children), context.streaming,
      )
    case 'linkReference':
      return renderLinkReference(node, key, context)
    case 'image':
      return renderImage(node.url, node.alt ?? '', key, context)
    case 'imageReference':
      return renderImageReference(node, key, context)
    case 'footnoteReference':
      return renderFootnoteReference(node, key, context)
    case 'definition':
    case 'footnoteDefinition':
      // Targets render elsewhere: definitions resolve references in place;
      // footnote bodies render in the trailing section.
      return null
    default:
      // Documented default for the merge-extensible union: node types without
      // a mapping (tableRow/tableCell outside a table, frontmatter, future
      // grammar contributions) render nothing.
      return null
  }
}

function renderCode(node: Md.Code, key: Key, context: MarkdownRenderContext): ReactNode {
  const language = node.lang ?? undefined
  if (node.value === '') {
    // Parity: the replaced pipeline kept the stock <pre> for an empty fence.
    return (
      <pre key={key}>
        <code className={language === undefined ? undefined : `language-${language}`} />
      </pre>
    )
  }
  // The replaced pipeline recovered the grammar id from the hast class with
  // /language-([\w-]+)/, which truncates at the first non-word character.
  const lang = language === undefined ? undefined : /^[\w-]+/.exec(language)?.[0]
  // Streaming keys are source offsets, stable while the fence grows, so the
  // block instance (and its incremental highlight session) survives every
  // chunk. A fence whose info string is still mid-chunk has no content yet and
  // took the empty-fence arm above, so `lang` here is final.
  if (lang === undefined) {
    return <FenceCodeBlock key={key} code={node.value} streaming={context.streaming} labels={context.labels.code} />
  }
  return (
    <MarkdownFenceSeat
      key={key} lang={lang} meta={node.meta ?? undefined} code={node.value} streaming={context.streaming} labels={context.labels.code}
    />
  )
}

/**
 * One fence whose language is final: the delegate's renderer when the owner
 * supplies one, otherwise the built-in math and code blocks. Reading the
 * delegate in this Component rather than in the render pass lets cached
 * streaming elements follow a provider change.
 */
function MarkdownFenceSeat({ lang, meta, code, streaming, labels }: {
  readonly lang: string
  readonly meta: string | undefined
  readonly code: string
  readonly streaming: boolean
  readonly labels: MarkdownCodeLabels
}): ReactNode {
  const { renderCode } = useMarkdownDelegate()
  if (renderCode !== undefined) {
    // The seat box spaces the fence among its siblings, so the delegate's blocks carry no margins of their own.
    return <div className={css.fenceSeat}>{renderCode({ lang: lang.toLowerCase(), code, streaming, meta })}</div>
  }
  // ```math fences render as display TeX once settled; while streaming they stay literal.
  if (!streaming && lang === 'math') return <FenceMathBlock code={code} />
  return <FenceCodeBlock lang={lang} code={code} streaming={streaming} labels={labels} />
}

/** A list is loose when it or any of its items is spread; every item then keeps its paragraphs. */
function listLoose(list: Md.List): boolean {
  return (list.spread ?? false) || list.children.some(listItemLoose)
}

function listItemLoose(item: Md.ListItem): boolean {
  return item.spread ?? item.children.length > 1
}

function renderList(node: Md.List, key: Key, context: MarkdownRenderContext): ReactNode {
  const loose = listLoose(node)
  const isTaskList = node.children.some(item => typeof item.checked === 'boolean')
  // The list class is what the sibling rules of the stylesheet lead to (MarkdownText.module.css).
  const properties: { start?: number; className: string } = { className: clsx(css.list, isTaskList && 'contains-task-list') }
  if (typeof node.start === 'number' && node.start !== 1) properties.start = node.start
  return createElement(
    node.ordered === true ? 'ol' : 'ul',
    { key, ...properties },
    ...node.children.map((item, index) => renderListItem(item, loose, index, context)),
  )
}

function renderListItem(
  item: Md.ListItem,
  loose: boolean,
  key: Key,
  context: MarkdownRenderContext,
): ReactNode {
  const entries = renderBlockEntries(item.children, context)
  const task = typeof item.checked === 'boolean'
  if (task) {
    const checkbox = <input key="task-checkbox" type="checkbox" checked={item.checked === true} disabled />
    const head = entries[0]
    if (head !== undefined && 'paragraph' in head) {
      head.paragraph = head.paragraph.length > 0 ? [checkbox, ' ', ...head.paragraph] : [checkbox]
    } else {
      entries.unshift({ paragraph: [checkbox] })
    }
  }
  // Newline placement and tight-paragraph unwrapping mirror
  // mdast-util-to-hast's list-item handler: a newline before every child
  // except a tight leading paragraph, and after a trailing non-paragraph
  // (or any trailing child when loose).
  const parts: ReactNode[] = []
  for (const [index, entry] of entries.entries()) {
    const isParagraph = 'paragraph' in entry
    if (loose || index !== 0 || !isParagraph) parts.push('\n')
    if (!isParagraph) parts.push(entry.element)
    else if (loose) parts.push(<p key={`p-${index}`} className={css.paragraph}>{entry.paragraph}</p>)
    else parts.push(<Fragment key={`p-${index}`}>{entry.paragraph}</Fragment>)
  }
  const tail = entries[entries.length - 1]
  if (tail !== undefined && (loose || !('paragraph' in tail))) parts.push('\n')
  return (
    <li key={key} className={task ? 'task-list-item' : undefined}>
      {parts}
    </li>
  )
}

/** Layout classes of cells, shared with the table's stylesheet. */
const COLUMN_CLASS: Readonly<Record<ColumnKind, string | undefined>> = {
  number: 'md-cell-number', mark: 'md-cell-mark', text: undefined,
}

function renderTable(node: Md.Table, key: Key, context: MarkdownRenderContext): ReactNode {
  const align = node.align ?? null
  const [headRow, ...bodyRows] = node.children
  const texts = node.children.map(row => row.children.map(cell => inlineText(cell).trim()))
  const [headTexts = [], ...bodyTexts] = texts
  // The row still being written does not count, or its column would move with every character.
  const settledRows = context.streaming ? bodyTexts.slice(0, -1) : bodyTexts
  const kinds = headTexts.map((_, column) => columnKind(settledRows.map(row => row[column] ?? '')))
  return (
    <MarkdownTable
      key={key} streaming={context.streaming} labels={context.labels.table}
      chart={context.streaming ? undefined : tableChart(headTexts, bodyTexts)}
      copyText={texts.map(row => row.join('\t')).join('\n')}
    >
      <table>
        {headRow !== undefined && <thead>{renderTableRow(headRow, 'th', align, kinds, 0, context)}</thead>}
        {bodyRows.length > 0 && (
          <tbody>
            {bodyRows.map((row, index) => renderTableRow(row, 'td', align, kinds, index + 1, context))}
          </tbody>
        )}
      </table>
    </MarkdownTable>
  )
}

function cellClass(cell: Md.TableCell | undefined, tag: 'th' | 'td', kind: ColumnKind | undefined): string | undefined {
  if (kind !== undefined && kind !== 'text') return COLUMN_CLASS[kind]
  if (tag === 'th') return undefined
  const isShort = cell === undefined || isShortCell(inlineText(cell).trim())
  return isShort ? 'md-cell-short' : 'md-cell-long'
}

function renderTableRow(
  row: Md.TableRow,
  cellTag: 'th' | 'td',
  align: readonly Md.AlignType[] | null,
  kinds: readonly ColumnKind[],
  key: Key,
  context: MarkdownRenderContext,
): ReactNode {
  // With column alignment present, every row renders exactly one cell per
  // column, padding or truncating the row (mdast-util-to-hast parity).
  const length = align === null ? row.children.length : align.length
  const cells: ReactNode[] = []
  for (let index = 0; index < length; index++) {
    const cell = row.children[index]
    // What the author asked for wins over what the column holds.
    const alignValue = align?.[index]
    cells.push(createElement(
      cellTag,
      {
        key: index, className: cellClass(cell, cellTag, kinds[index]),
        style: alignValue == null ? undefined : { textAlign: alignValue },
      },
      ...(cell === undefined ? [] : renderChildren(cell.children, context)),
    ))
  }
  return <tr key={key}>{cells}</tr>
}

/**
 * True when an anchor's markdown children are all images, so the anchor is a
 * clickable picture (badge, thumbnail): the leading URL glyph would dangle
 * beside the image instead of leading link text, so those anchors skip it.
 */
function anchorWrapsOnlyImages(children: Md.PhrasingContent[]): boolean {
  return children.length > 0 && children.every(child => child.type === 'image' || child.type === 'imageReference')
}

/**
 * Render one literal link found in a text.
 * @param link - where it leads.
 * @param children - the text it covers, styled as its surroundings are.
 * @param key - identity among its siblings.
 * @param breaks - whether a file link too long for its line breaks between the parts of the name; command output keeps its lines.
 * @returns the link, or only its text where the surrounding view cannot open it.
 */
export function renderLiteralLink(link: LiteralLink, children: ReactNode[], key: Key, breaks = false): ReactNode {
  if (link.kind === 'url') return renderSafeLink(link.href, children, key, false)
  const file = { path: link.path, ...link.line === undefined ? {} : { line: link.line } }
  return <MarkdownFileLink key={key} file={file} glyph={false} breaks={breaks}>{children}</MarkdownFileLink>
}

/** After a slash, and after a dot or hyphen inside a name; a leading dot or the dashes of an option stay with their word. */
const NAME_BREAK = /(?<=[/\\])(?=[^/\\])|(?<=[\p{L}\p{N}][.-])(?=[\p{L}\p{N}])/u

/**
 * Let a name too long for its line break between its parts rather than anywhere. Only for boxes that move to the next
 * line whole: in running text a short name would break here too.
 */
function breakable(text: string): ReactNode {
  const parts = text.split(NAME_BREAK)
  if (parts.length === 1) return text
  return parts.map((part, index) => <Fragment key={index}>{index > 0 && <wbr />}{part}</Fragment>)
}

/** Keep the spelling of a text while what it names can be opened; a complete inline code token may name a file alone. */
function ProseFile({ link, text }: { link: Extract<LiteralLink, { kind: 'file' }>; text: string }) {
  const { hasFile } = useMarkdownDelegate()
  const [found, setFound] = useState<string>()
  useEffect(() => {
    if (!hasFile) return
    const controller = new AbortController()
    void hasFile(link.path, controller.signal).then((exists) => {
      if (!controller.signal.aborted) setFound(exists ? link.path : undefined)
    }, () => { if (!controller.signal.aborted) setFound(undefined) })
    return () => { controller.abort() }
  }, [hasFile, link.path])
  if (hasFile ? found !== link.path : link.line === undefined) return text
  return renderLiteralLink(link, [text], link.start, true)
}

function linkedText(text: string, inline = false): ReactNode {
  if (inline && isFileName(text)) return renderLiteralLink({ start: 0, end: text.length, kind: 'file', path: text }, [breakable(text)], 'file', true)
  // In a command written as inline code an address is an argument, so there only a whole token is one to open.
  const links = literalLinks(text, !inline).filter(({ kind, start, end }) => !inline || kind === 'file' || end - start === text.length)
  const written = (part: string): ReactNode => inline ? breakable(part) : part
  if (links.length === 0) return written(text)
  const parts: ReactNode[] = []
  let cursor = 0
  for (const link of links) {
    parts.push(
      <Fragment key={`before-${link.start}`}>{written(text.slice(cursor, link.start))}</Fragment>,
      !inline && link.kind === 'file'
        ? <ProseFile key={link.start} link={link} text={text.slice(link.start, link.end)} />
        : renderLiteralLink(link, [written(text.slice(link.start, link.end))], link.start, true),
    )
    cursor = link.end
  }
  parts.push(<Fragment key="rest">{written(text.slice(cursor))}</Fragment>)
  return parts
}

/** Anchor over a safe absolute href, with optional owner navigation for HTTP(S). */
function renderSafeLink(href: string, children: ReactNode[], key: Key, glyph = true): ReactNode {
  const safeHref = sanitizeUrl(href)
  if (safeHref === '') return <Fragment key={key}>{children}</Fragment>
  return <MarkdownAnchor key={key} href={safeHref} glyph={glyph}>{children}</MarkdownAnchor>
}

function MarkdownAnchor({ href, glyph, children }: {
  readonly href: string
  readonly glyph: boolean
  readonly children: ReactNode[]
}): ReactNode {
  const { openExternalLink, getTriggerProps } = useMarkdownDelegate()
  const external = ['http:', 'https:'].includes(new URL(href).protocol)
  const open = external ? openExternalLink : undefined
  return (
    <a
      href={href}
      {...external ? getTriggerProps?.({ kind: 'url', url: href }) : {}}
      {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
      onClick={open === undefined ? undefined : (event) => {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
        event.preventDefault()
        open(href)
      }}
    >
      {glyph && <LinkIconMedium kind="url" href={href} className={css.linkIcon} />}
      {children}
    </a>
  )
}

/** Local destinations use the scoped file delegate after settlement. */
function renderAnchor(url: string, children: ReactNode[], key: Key, glyph = true, streaming = false): ReactNode {
  const file = parseFileLink(url)
  if (file !== undefined) {
    if (streaming) return <Fragment key={key}>{children}</Fragment>
    return <MarkdownFileLink key={key} file={file} glyph={glyph} breaks>{children}</MarkdownFileLink>
  }
  return renderSafeLink(normalizeUri(url), children, key, glyph)
}

/** `MouseEvent.button` of the middle button. */
const MIDDLE_BUTTON = 1

/** The options a local link's open carries; none for a plain click on a link without a line. */
function openFileOptions(line: number | undefined, isBeside: boolean): MarkdownOpenFileOptions | undefined {
  if (line === undefined && !isBeside) return undefined
  return { ...line === undefined ? {} : { line }, ...isBeside ? { preferNewPane: true } : {} }
}

function MarkdownFileLink({ file, glyph, breaks, children }: {
  readonly file: { path: string; line?: number }
  readonly glyph: boolean
  readonly breaks: boolean
  readonly children: ReactNode[]
}): ReactNode {
  const { openFile, pointFile, fileImages, getTriggerProps } = useMarkdownDelegate()
  const [load] = useState(nextImageLoad)
  // A link that goes away under the pointer gets no pointerleave: let its owner know it is no longer pointed at.
  const isPointed = useRef(false)
  useEffect(() => () => {
    if (isPointed.current) pointFile?.(undefined)
  }, [pointFile])
  if (openFile === undefined) return <>{children}</>
  const open = (event: MouseEvent): void => {
    const isBeside = event.shiftKey || event.button === MIDDLE_BUTTON
    openFile(file.path, openFileOptions(file.line, isBeside))
  }
  // Pure-image anchors already contain their preview and keep one navigation target.
  const preview = glyph && classifyLinkPath(file.path) === 'image' ? fileImages : undefined
  const resolved = preview?.resolve(file.path)
  const src = resolved === undefined ? undefined : freshImageUrl(resolved, load)
  const anchor = (
    <button
      type="button"
      className={clsx(css.fileMention, css.fileLink)}
      title={src === undefined ? file.path : undefined}
      {...getTriggerProps?.({ kind: 'file', ...file })}
      onClick={open}
      // A middle press would start the browser's autoscroll; the middle click opens the link beside instead.
      onMouseDown={(event) => {
        if (event.button === MIDDLE_BUTTON) event.preventDefault()
      }}
      onAuxClick={(event) => {
        if (event.button !== MIDDLE_BUTTON) return
        event.preventDefault()
        open(event)
      }}
      onPointerEnter={() => {
        isPointed.current = true
        pointFile?.(file.path)
      }}
      onPointerLeave={() => {
        isPointed.current = false
        pointFile?.(undefined)
      }}
    >
      {glyph && <LinkIconMedium kind={classifyLinkPath(file.path)} className={css.linkIcon} />}
      {breaks ? children.map(child => typeof child === 'string' ? breakable(child) : child) : children}
    </button>
  )
  if (src === undefined || preview === undefined) return anchor
  return <HoverCard inline anchor={anchor}
    content={<>
      <ImagePreview src={src} alt={file.path} loadingLabel={preview.labels.loading} failedLabel={preview.labels.failed} />
      <span className={css.previewName}>{file.path.split(/[\\/]/u).pop()}</span>
    </>} />
}

/**
 * The complete inline-code value when it is exactly an absolute HTTP(S) URL
 * (no surrounding whitespace); anything else stays inert code.
 */
function inlineCodeHttpUrl(value: string): string | undefined {
  if (value.trim() !== value) return undefined
  try {
    const protocol = new URL(value).protocol
    return protocol === 'http:' || protocol === 'https:' ? value : undefined
  } catch {
    // Not an absolute URL at all — the only way new URL() rejects a string.
    return undefined
  }
}

function renderImage(url: string, alt: string, key: Key, context: MarkdownRenderContext): ReactNode {
  return <MarkdownImage key={`${key}:${url}`} destination={url} alt={alt}
    pathImages={context.pathImages} streaming={context.streaming} inLink={context.inLink === true} />
}

function MarkdownImage({ destination, alt, pathImages, streaming, inLink }: {
  destination: string
  alt: string
  pathImages: MarkdownPathImages | undefined
  streaming: boolean
  inLink: boolean
}): ReactNode {
  const { fileImages } = useMarkdownDelegate()
  const remoteImages = useRemoteImages()
  const [isWanted, setWanted] = useState(false)
  const want = useCallback(() => { setWanted(true) }, [])
  const [load] = useState(nextImageLoad)
  const file = streaming ? undefined : parseFileLink(destination)
  const resolved = file === undefined ? undefined : fileImages?.resolve(file.path)
  const src = resolved === undefined ? imageSource(destination, pathImages, load) : freshImageUrl(resolved, load)
  if (src === undefined) return <span className={css.imageAlt}>{alt}</span>
  const remote = resolved === undefined ? remoteImageUrl(sanitizeUrl(normalizeUri(destination))) : undefined
  if (remote !== undefined && !remoteImages.loads && !isWanted) {
    const label = [remoteImages.ask(new URL(remote).host), alt].filter(Boolean).join(' · ')
    // Inside a link the press belongs to the link.
    if (inLink) return <span className={css.imageAlt}>{label}</span>
    return <button type="button" className={css.remoteImage} data-remote-image="" title={destination} onClick={want}>{label}</button>
  }
  return <LoadedMarkdownImage key={src} src={src} alt={alt} destination={destination} preview={inLink ? undefined : fileImages} />
}

function LoadedMarkdownImage({ src, alt, destination, preview }: {
  src: string
  alt: string
  destination: string
  preview: ReturnType<typeof useMarkdownDelegate>['fileImages']
}): ReactNode {
  const { getTriggerProps } = useMarkdownDelegate()
  const [failed, setFailed] = useState(false)
  const [open, setOpen] = useState(false)
  const close = useCallback(() => { setOpen(false) }, [])
  if (failed) return <span className={css.imageAlt}>{preview === undefined ? '' : `${preview.labels.failed} · `}{alt || destination}</span>
  const file = parseFileLink(destination)
  const contextMenuProps = getTriggerProps?.({ kind: 'image', url: src, ...(file === undefined ? {} : { path: file.path }) })
  const imageProps = { className: css.image, src, alt, onError: () => { setFailed(true) },
    loading: 'lazy' as const, decoding: 'async' as const, referrerPolicy: 'no-referrer' as const }
  if (preview === undefined) return <img {...imageProps} {...contextMenuProps} />
  const localFileName = file?.path.split(/[\\/]/u).at(-1)
  const urlFileName = destination.split('/').at(-1)?.split(/[?#]/u)[0]
  const exportName = localFileName || urlFileName || 'image'
  const img = <DraggableImage
    fileDrag={preview.fileDrag}
    {...imageProps}
    resourceAddress={file === undefined ? undefined : preview.resourceAddress?.(file.path)}
    name={exportName}
  />
  return <>
    <button type="button" className={css.imageButton} title={preview.labels.open}
      {...contextMenuProps}
      aria-label={alt ? `${preview.labels.open}: ${alt}` : preview.labels.open}
      onClick={() => { setOpen(true) }}>{img}</button>
    {open && <ImageLightbox src={src} alt={alt} labels={preview.labels} onClose={close} contextMenuProps={contextMenuProps} />}
  </>
}

/** The bracketed source text a reference reverts to when its definition is missing. */
function referenceSuffix(node: Md.LinkReference | Md.ImageReference): string {
  if (node.referenceType === 'collapsed') return '][]'
  if (node.referenceType === 'full') return `][${node.label ?? node.identifier}]`
  return ']'
}

function renderLinkReference(
  node: Md.LinkReference,
  key: Key,
  context: MarkdownRenderContext,
): ReactNode {
  const definition = context.targets.definitions.get(node.identifier.toUpperCase())
  if (definition === undefined) {
    // The grammar only emits references whose definitions exist somewhere in
    // the same parse, but incremental segments and hand-built trees may still
    // present unresolved ones: revert to the bracketed source text — which is
    // not an anchor, so mentions inside it stay live.
    return <Fragment key={key}>{'['}{renderChildren(node.children, context)}{referenceSuffix(node)}</Fragment>
  }
  const rendered = renderChildren(node.children, { ...context, inLink: true })
  return renderAnchor(definition.url, rendered, key, !anchorWrapsOnlyImages(node.children), context.streaming)
}

function renderImageReference(
  node: Md.ImageReference,
  key: Key,
  context: MarkdownRenderContext,
): ReactNode {
  const definition = context.targets.definitions.get(node.identifier.toUpperCase())
  if (definition === undefined) return `![${node.alt ?? ''}${referenceSuffix(node)}`
  return renderImage(definition.url, node.alt ?? '', key, context)
}

function renderFootnoteReference(
  node: Md.FootnoteReference,
  key: Key,
  context: MarkdownRenderContext,
): ReactNode {
  const id = node.identifier.toUpperCase()
  const seen = context.footnoteCounts.get(id)
  if (seen === undefined) context.footnoteOrder.push(id)
  context.footnoteCounts.set(id, (seen ?? 0) + 1)
  // The in-page anchor is not an absolute URL, so only the numbered
  // superscript renders (matching the replaced pipeline's unwrapped link).
  return <sup key={key}>{String(context.footnoteOrder.indexOf(id) + 1)}</sup>
}

/**
 * Render the trailing footnote section for every footnote referenced during
 * the pass, in first-reference order, with one plain-text back-reference
 * marker per rendered reference.
 * @param context - The pass state after all blocks rendered.
 * @returns The section, or null when no referenced footnote has a definition.
 */
export function renderFootnoteSection(context: MarkdownRenderContext): ReactNode | null {
  const items: ReactNode[] = []
  for (const id of context.footnoteOrder) {
    const definition = context.targets.footnotes.get(id)
    if (definition === undefined) continue
    const count = context.footnoteCounts.get(id) ?? 0
    const backrefs: ReactNode[] = []
    for (let reference = 1; reference <= count; reference++) {
      if (backrefs.length > 0) backrefs.push(' ')
      backrefs.push('↩')
      if (reference > 1) backrefs.push(<sup key={`re-${reference}`}>{String(reference)}</sup>)
    }
    const entries = renderBlockEntries(definition.children, context)
    const tail = entries[entries.length - 1]
    const body: ReactNode[] = entries.map((entry, index) => (
      'paragraph' in entry
        ? (
          <p key={`p-${index}`} className={css.paragraph}>
            {entry.paragraph}
            {entry === tail && <>{' '}{backrefs}</>}
          </p>
        )
        : entry.element
    ))
    // Without a trailing paragraph the back-references join the block list
    // itself (and pick up the wrap newlines), as in the replaced pipeline.
    if (tail === undefined || !('paragraph' in tail)) body.push(...backrefs)
    items.push(
      <li key={id} id={`user-content-fn-${normalizeUri(id.toLowerCase())}`}>
        {wrapBlockChildren(body, true)}
      </li>,
    )
  }
  if (items.length === 0) return null
  return (
    <section key="footnotes" data-footnotes className="footnotes">
      <h2 id="footnote-label" className="sr-only">{context.labels.footnotes}</h2>
      <ol className={css.list}>{items}</ol>
    </section>
  )
}
