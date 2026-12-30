import { displayRows, reuseRows, type ChatRow } from './rows.ts'
import { failedFirst, working } from '../../model/composer/index.ts'
import type { ChatState } from '../../model/index.ts'
import type { OutgoingMessage } from '../../model/types.ts'
import type { ReadingPosition, ToolCallTimelineItem } from '@openatelier/contracts-backend'
import { button, copy, element } from '../elements.ts'
import { icon } from '../icons.ts'
import { firstBelow, topOfWords, wordsBelow } from './place.ts'
import { settler } from './settle.ts'
import { drawRow, raw } from './details/index.ts'
import { isWithinTurn, turnLines, type TurnLine } from './turns.ts'
import { pictureShown, readBrokenPictures, sentPicture } from './details/pictures.ts'
import type { RowContext, RowView } from './details/types.ts'

function time(row: ChatRow) {
  const date = new Date(row.timestamp)
  if (!Number.isFinite(date.getTime())) return ''
  return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
}

/** Plan approval can outlive the provider's turn. Only the replies after the last user message wait. */
export function replyActionsEnd(rows: readonly ChatRow[], state: ChatState) {
  if (!state.timeline.running && !state.requests.pending.length) return rows.length
  return rows.findLastIndex(row => row.item.type === 'user_message') + 1
}

/** These are drawn here, everything else by its own drawing. */
type Plain = ChatRow & { item: { type: 'user_message' | 'notification' | 'error' } }
const isPlain = (row: ChatRow): row is Plain => ['user_message', 'notification', 'error'].includes(row.item.type)

const fileMark = (name: string) => element('span', '', icon('file-text', 13), name)
function userRow(text: string, files: readonly HTMLElement[], actions?: HTMLElement) {
  const node = element('div', 'userRow')
  if (files.length) node.append(element('div', 'sent-files', ...files))
  if (text) node.append(element('div', 'bubble', text))
  if (actions) node.append(actions)
  return node
}

type FileNames = (id: string) => readonly string[] | undefined

function render(row: Plain, context: RowContext, sent: FileNames): HTMLElement {
  const item = row.item
  switch (item.type) {
    case 'user_message': {
      const images = (item.images ?? []).slice()
      const names = item.clientMessageId ? sent(item.clientMessageId) ?? [] : []
      const files = names.map((name) => {
        const index = images.findIndex(({ fileName }) => fileName === name)
        const [image] = index < 0 ? [] : images.splice(index, 1)
        return image ? sentPicture(image.id, name, context, row.id) : fileMark(name)
      })
      files.push(...images.map(({ id, fileName }) => sentPicture(id, fileName, context, row.id)))
      const text = item.text.trim() || files.length ? item.text : '只发了附件'
      return userRow(text, files,
        element('div', 'actions', time(row), copy(item.text), button('回退', '', undefined, 'rotate-ccw', 15)))
    }
    case 'notification':
    case 'error': return element('p', item.type, item.message)
  }
}

const kindOf = ({ item }: ChatRow) => item.type === 'tool_call' ? item.type + item.detail.type : item.type

function view(row: ChatRow, context: RowContext, sent: FileNames): RowView {
  if (!isPlain(row)) return drawRow(row, context)
  const node = render(row, context, sent)
  return { node, update(next) { if (isPlain(next)) node.replaceChildren(...render(next, context, sent).childNodes) } }
}

/** A part starts with a question where it can, as nothing there shares a margin with the row before. */
const fewestRows = 25
const mostRows = 100
const charactersPerLine = 28
/** Rows drawn at once when a view opens, enough for the largest card. The rest follows while there is time in a frame. */
const openingRows = 60
const fillingRows = 25
const fillingTime = 8
/** Older messages are read this close to the first one. */
const nearStart = 96
const nearEnd = 8

const lineHeight = 28

/** Only the length of the scrollbar depends on this, until the part is drawn once and the browser knows better. */
function expectedHeight({ item }: ChatRow) {
  switch (item.type) {
    case 'user_message':
    case 'assistant_message':
      return 60 + 24 * item.text.split('\n').reduce((lines, line) => lines + Math.ceil(line.length / charactersPerLine), 0)
    default: return lineHeight
  }
}

/**
 * The rows of a conversation, in parts the browser skips while they are out of view. An update touches the rows that
 * changed and measures a few at most, so its cost does not depend on the length of the conversation.
 *
 * The view follows the end until the user scrolls away from it, and then stays with the row they read.
 */
export function transcript({ reading: opening, onRead, loadOlder, context, firstFailure }: {
  reading?: ReadingPosition | undefined
  onRead(reading?: ReadingPosition): void
  loadOlder(): void
  context: RowContext
  /** Takes the place of the reply to a first message that opened no conversation. */
  firstFailure: HTMLElement
}) {
  const activity = element('div', 'activity')
  activity.setAttribute('role', 'status')
  /** Messages on their way, and first ones that opened no conversation. */
  const outgoing = element('div', 'outgoing')
  let outgoingIds = ''
  const sentFiles: FileNames = id => latest?.composer.sentFiles?.get(id)
  const column = element('div', 'column', element('div', 'part', activity))
  const older = button('加载更早', 'older', loadOlder)
  const down = button('回到底部', 'to-end', toEnd, 'chevron-down', 18)
  const root = element('main', 'transcript', older, column, down)
  const views = new Map<string, RowView>()
  const summaries = new Map<string, HTMLElement>()
  const ids = new WeakMap<Element, string>()
  const heights = new WeakMap<Element, number>()
  /** The whole conversation, and the rows of it drawn so far, which have no gaps. */
  let all: readonly ChatRow[] = []
  let rows: readonly ChatRow[] = []
  let isEndDrawn = false
  let filling = 0
  /** The first page when older ones were last asked for. Asking again without anything new would never end. */
  let askedAt: unknown
  let latest: ChatState | undefined
  let pages: ChatState['timeline']['pages'] | undefined
  let actionsEnd = 0
  /** What decided about the ends of turns when they were last looked at. */
  let summarized: readonly unknown[] = []
  /** Where the running turn begins. It has no line, so what arrives in it needs no look at the rest of it. */
  let active: { index: number; row: ChatRow } | undefined
  /** The first row in view while the user reads, nothing while the view follows the end. */
  let reading: ReadingPosition | undefined
  let reported = opening
  let isMoved = false
  const settle = settler(root, {
    onUserScroll,
    onRelease() { if (!reading) follow() },
  })
  const { leftToEnd } = settle

  const nodeOf = (row: ChatRow) => views.get(row.id)!.node
  const isRow = (node: Element | null): node is HTMLElement => !!node && ids.has(node)
  /** The canvas can be zoomed. Scrolling is not. */
  const scale = () => root.getBoundingClientRect().height / root.offsetHeight || 1
  /** Where the words of a row begin. The line above a reply comes as its turn ends, and is not what the user reads. */
  function topOf(row: Element) {
    const first = row.firstElementChild
    const words = first?.className === 'summary' ? first.nextElementSibling : undefined
    return inView((words ?? row).getBoundingClientRect().top)
  }
  const inView = (height: number) => (height - root.getBoundingClientRect().top) / scale()
  /** Where a place that was noted is now. The words of a message are found again however wide the view has become. */
  function topAt({ row, words }: ReadingPosition) {
    const node = views.get(row)?.node
    if (!node) return
    const top = words && topOfWords(node, words)
    return top === undefined ? topOf(node) : inView(top)
  }

  function rowInView() {
    const { top } = root.getBoundingClientRect()
    const part = firstBelow(column.children, top)
    if (!part) return
    // The line below the last reply is no row, and measures 0 while there is nothing to say.
    const row = firstBelow([...part.children].filter(isRow), top)
    if (row) return row
    // Only the space below the last row of a part can be in view.
    const next = part.nextElementSibling?.firstElementChild ?? null
    return isRow(next) ? next : undefined
  }
  function nextRow(node: Element) {
    const next = node.nextElementSibling ?? node.parentElement!.nextElementSibling?.firstElementChild ?? null
    return isRow(next) ? next : undefined
  }

  function startsPart(row: ChatRow, part: Element) {
    const count = part.childElementCount
    return count >= mostRows || (count >= fewestRows && row.item.type === 'user_message')
  }
  function newPart(before: Element | null) {
    const part = element('div', 'part')
    column.insertBefore(part, before)
    if (!before) part.append(...(outgoing.isConnected ? [outgoing] : []), activity)
    return part
  }
  function insert(row: ChatRow, node: HTMLElement, previous: HTMLElement | undefined) {
    if (!previous) {
      const first = column.firstElementChild!
      const part = isRow(first.firstElementChild) ? newPart(first) : first
      part.prepend(node)
      return
    }
    const part = previous.parentElement!
    const isLast = !isRow(previous.nextElementSibling)
    if (isLast && startsPart(row, part)) newPart(part.nextElementSibling).prepend(node)
    else previous.after(node)
  }

  /** A record can lack what its drawing needs. It alone is then shown as it came, until a later report can be drawn. */
  function present(row: ChatRow, old: ChatRow | undefined, known: RowView | undefined): RowView {
    if (known && old === row) return known
    try {
      // A tool can turn out to be another one than its first report said.
      if (known && old && !known.isFallback && kindOf(old) === kindOf(row)) {
        known.update(row)
        return known
      }
      const next = view(row, context, sentFiles)
      heights.set(next.node, expectedHeight(row))
      return next
    } catch (error) {
      if (known?.isFallback) {
        known.update(row)
        return known
      }
      globalThis.reportError(error)
      const next: RowView = { ...raw(row), isFallback: true }
      heights.set(next.node, lineHeight)
      return next
    }
  }

  /** Replace the rows between those both lists begin and end with. */
  function reconcile(current: readonly ChatRow[], from: number, kept: number) {
    const arrived = current.slice(from, current.length - kept)
    const arrivedIds = new Set(arrived.map(row => row.id))
    const held = new Map(rows.slice(from, rows.length - kept).map(row => [row.id, row]))
    const parts = new Set<HTMLElement>()
    for (const id of held.keys()) {
      if (arrivedIds.has(id)) continue
      const { node } = views.get(id)!
      parts.add(node.parentElement!)
      node.remove()
      views.delete(id)
      summaries.delete(id)
    }
    let previous = from ? nodeOf(current[from - 1]!) : undefined
    for (const row of arrived) {
      const known = views.get(row.id)
      const next = present(row, held.get(row.id), known)
      const { node } = next
      if (next !== known) {
        known?.node.replaceWith(node)
        views.set(row.id, next)
        summaries.delete(row.id)
        ids.set(node, row.id)
      }
      const isInPlace = node.isConnected && (previous ? nextRow(previous) === node : column.querySelector('.part > :first-child') === node)
      if (!isInPlace) {
        insert(row, node, previous)
        parts.add(node.parentElement!)
      }
      previous = node
    }
    for (const part of parts) {
      if (!isRow(part.firstElementChild) && !part.contains(activity)) {
        part.remove()
        continue
      }
      let height = 0
      for (const node of part.children) height += heights.get(node) ?? 0
      part.style.containIntrinsicBlockSize = 'auto ' + height + 'px'
    }
  }

  /** A sent message shows at once, and gives way in the same frame its real one is drawn. */
  function showOutgoing(state: ChatState) {
    const failed = failedFirst(state)
    const messages = state.composer.outgoing.filter(({ messageId, queued }) =>
      !queued && !all.some(({ item }) => item.type === 'user_message' && item.clientMessageId === messageId))
    const ids = [...failed.map(({ id }) => id), ...messages.map(({ messageId }) => messageId)].join()
    if (ids === outgoingIds) return
    outgoingIds = ids
    const marks = ({ attachments }: Pick<OutgoingMessage, 'attachments'>) => attachments.map(file => fileMark(file.fileName))
    outgoing.replaceChildren(
      ...failed.map(message => userRow(message.text, marks(message))), ...(failed.length ? [firstFailure] : []),
      // The real message comes with actions. Their room is kept, so nothing moves then.
      ...messages.map(message => userRow(message.text, marks(message), element('div', 'actions'))))
    if (ids) activity.before(outgoing)
    else outgoing.remove()
  }

  /** The end of a turn goes above its last reply. */
  /** It belongs to its row, so rows come and go without regard to it. A row can have dropped it with an update. */
  function showSummary({ row, isAbove, outcome, duration }: TurnLine) {
    const node = nodeOf(row)
    const text = [outcome, duration && '用时 ' + duration].filter(Boolean).join('，')
    const known = summaries.get(row.id)
    if (known?.parentElement === node && known.textContent === text) return
    const line = element('div', 'summary', outcome)
    if (duration) line.append(outcome ? '，用时 ' : '用时 ', element('span', 'duration', duration))
    known?.remove()
    summaries.set(row.id, line)
    if (isAbove) node.prepend(line)
    else node.append(line)
  }
  function summarize(from: number, to: number, state: ChatState) {
    const { first, end, lines, active: index } = turnLines(rows, from, to, isEndDrawn, state)
    if (index !== undefined) active = { index, row: rows[index]! }
    else if (end === rows.length) active = undefined
    const ending = new Set(lines.map(({ row }) => row.id))
    for (const { id } of rows.slice(first, end)) {
      if (ending.has(id)) continue
      summaries.get(id)?.remove()
      summaries.delete(id)
    }
    for (const line of lines) showSummary(line)
  }

  /** The row being read, or the first after it that stays, if rows change at or above it. */
  function anchorFor(from: number, current: readonly ChatRow[]): ReadingPosition | undefined {
    if (!reading || from === rows.length) return
    let node: Element | undefined = views.get(reading.row)?.node
    if (!node) return
    const isBelow = node.compareDocumentPosition(nodeOf(rows[from]!)) & Node.DOCUMENT_POSITION_FOLLOWING
    if (isBelow) return
    const staying = new Set(current.map(row => row.id))
    while (node && !staying.has(ids.get(node)!)) node = nextRow(node)
    if (!node) return
    const row = ids.get(node)!
    // In a tab that is not shown everything measures 0, and the place noted before is the one to come back to.
    const place = row === reading.row ? reading : { row, offset: 0 }
    return root.clientHeight ? { ...place, offset: topAt(place)! } : place
  }

  /** The row being read was put in place, and the user has not scrolled since. */
  let isPlaced = false
  /** How far above the end the user stopped, while that still counts as the end. */
  let gap = 0
  /** Stay at the end as it moves. */
  function follow() {
    settle.start(() => leftToEnd() - gap)
  }
  function read(position: ReadingPosition | undefined) {
    reading = position
    down.hidden = !position
    keepAnchoring()
  }
  /**
   * The browser scrolls too as heights change, so that what is in view stays.
   * Where a place is kept from here, that would look like the user.
   */
  function keepAnchoring() {
    root.style.overflowAnchor = reading && !isPlaced ? 'auto' : 'none'
  }
  function goTo(position: ReadingPosition) {
    isPlaced = true
    keepAnchoring()
    settle.start(() => {
      const top = topAt(position)
      return top === undefined ? undefined : top - position.offset
    })
  }
  /** Out of the page the view loses its scrolling, so what it shows on its return is not what the user reads. */
  let isAway = false
  /** Another width breaks the text into other lines, and the same goes for what shows by then. */
  let width = 0
  /**
   * Whatever looks at the view first on its return puts it in place: a reply, more of the history or the canvas.
   *
   * @returns Whether it was out of place.
   */
  function comeBack() {
    if (!root.clientHeight) {
      isAway = true
      return false
    }
    if (!isAway && root.clientWidth === width) return false
    isAway = false
    width = root.clientWidth
    if (reading) goTo(reading)
    else follow()
    return true
  }
  function placeInView(): ReadingPosition | undefined {
    const node = rowInView()
    if (!node) return
    const words = wordsBelow(node, root.getBoundingClientRect().top)
    const place = { row: ids.get(node)!, offset: 0, ...(words && { words }) }
    return { ...place, offset: topAt(place)! }
  }
  function onUserScroll() {
    if (comeBack() || !rows.length) return
    isMoved = true
    isPlaced = false
    const left = leftToEnd()
    const isAtEnd = left <= nearEnd
    gap = isAtEnd ? left : 0
    read(isAtEnd ? undefined : placeInView())
    askedAt = undefined
  }

  /** Rows can have been joined since the place was noted, and then go by the number of the first. */
  function known(position: ReadingPosition): ReadingPosition | undefined {
    const { row } = position
    if (all.some(({ id }) => id === row)) return position
    const cut = row.lastIndexOf('/')
    const seq = Number(row.slice(cut + 1))
    const joined = all.find(({ id, seqStart, seqEnd }) => id.slice(0, id.lastIndexOf('/')) === row.slice(0, cut) && seqStart <= seq && seq <= seqEnd)
    return joined && { ...position, row: joined.id }
  }

  /** The drawn stretch of the conversation as it is now, or the one to begin with. */
  function stretch() {
    if (rows.length) {
      const start = all.findIndex(row => row.id === rows[0]!.id)
      const last = rows.at(-1)!.id
      const end = isEndDrawn ? all.length : all.findLastIndex(row => row.id === last) + 1
      if (start >= 0 && end > start) return { start, end }
    }
    const index = reading ? all.findIndex(row => row.id === reading!.row) : all.length
    const end = Math.min(all.length, index + openingRows / 2)
    return { start: Math.max(0, end - openingRows), end }
  }

  /** Down to the end first, where replies arrive, then up by whole parts. */
  function extend({ start, end }: ReturnType<typeof stretch>) {
    if (end < all.length) return { start, end: Math.min(all.length, end + fillingRows) }
    let first = Math.max(0, start - fewestRows)
    while (first && start - first < mostRows && all[first]!.item.type !== 'user_message') first--
    return { start: first, end }
  }

  function draw({ start, end }: ReturnType<typeof stretch>, state: ChatState) {
    comeBack()
    const current = start || end < all.length ? all.slice(start, end) : all
    isEndDrawn = end === all.length
    let from = 0
    while (from < rows.length && rows[from] === current[from]) from++
    let kept = 0
    const most = Math.min(rows.length, current.length) - from
    while (kept < most && rows[rows.length - 1 - kept] === current[current.length - 1 - kept]) kept++

    const isChanged = from + kept < Math.max(rows.length, current.length)
    // The button for older messages lies above all rows and moves them as it comes and goes.
    const hasOlder = !!pages?.[0]?.hasOlder
    const isShifted = older.hidden === hasOlder
    // The end of a turn can come without a row, late, and for an earlier turn.
    const phase = [state.timeline.ended, state.timeline.running, state.timeline.turnId, state.requests.pending.length, isEndDrawn]
    const isSamePhase = phase.every((value, index) => value === summarized[index])
    summarized = phase
    // The end of a turn puts a line above its reply, and can take one away.
    const isAnyMoved = isShifted || !isSamePhase
    const anchor = isChanged || isAnyMoved ? anchorFor(isAnyMoved ? 0 : from, current) : undefined
    older.hidden = !hasOlder
    if (isChanged) {
      reconcile(current, from, kept)
      rows = current
    }
    const finished = Math.min(rows.length, Math.max(0, replyActionsEnd(all, state) - start))
    for (let index = Math.min(finished, actionsEnd, from); index < rows.length; index++) {
      nodeOf(rows[index]!).classList.toggle('unfinished', index >= finished)
    }
    actionsEnd = finished
    if (!isSamePhase) summarize(0, rows.length, state)
    else if (isChanged) {
      // Older messages move the beginning. Then it is found again.
      const isActive = active && rows[active.index] === active.row && isWithinTurn(rows, active.index, from, rows.length - kept)
      if (!isActive) summarize(from, rows.length - kept, state)
    }
    showOlder(state.timeline)
    if (!reading) {
      if (!settle.isHeld) follow()
    } else if (anchor) {
      // A place out of reach for now, near the end, stays the one to go to.
      const isWaiting = isPlaced && anchor.row === reading.row
      if (!isWaiting) reading = anchor
      settle.moveBy(topAt(anchor)! - anchor.offset)
    }
  }

  const isWhole = () => isEndDrawn && rows.length === all.length
  function fill() {
    filling = 0
    const begin = performance.now()
    while (!isWhole() && performance.now() - begin < fillingTime) draw(extend(stretch()), latest!)
    askOlder()
    if (!isWhole()) filling = requestAnimationFrame(fill)
  }

  function showOlder({ older: { loading, error } }: ChatState['timeline']) {
    const text = loading ? '正在加载…' : error ? '没读出来 · ' + error.message + ' · 点一下重试' : '加载更早'
    if (older.textContent !== text) older.textContent = text
    older.disabled = loading
  }
  function askOlder() {
    const timeline = latest?.timeline
    if (!timeline || !isWhole() || older.hidden || timeline.older.loading || timeline.older.error || askedAt === timeline.pages[0]) return
    if (settle.isActive && reading) return
    if (!root.clientHeight || (root.scrollTop > nearStart && root.scrollHeight > root.clientHeight)) return
    askedAt = timeline.pages[0]
    loadOlder()
  }

  function update(state: ChatState) {
    settle.notice()
    latest = state
    const isOpening = !rows.length
    const current = displayRows(state.timeline.pages, state.timeline.live, state.timeline)
    all = pages === state.timeline.pages ? current : reuseRows(all, current)
    pages = state.timeline.pages
    const message = currentActivity(state)
    if (activity.textContent !== message) activity.textContent = message
    showOutgoing(state)
    if (opening && all.length) {
      read(known(opening))
      opening = undefined
      draw(stretch(), state)
      if (reading) goTo(reading)
    } else {
      // The first of the older rows come in as the button above them goes. Alone, its going leaves nothing to scroll back by.
      draw(isOpening ? stretch() : extend(stretch()), state)
    }
    if (filling) return
    // What a view opens with is seen before the rest is drawn. A page that arrives later is what the user waits for.
    if (isOpening && !isWhole()) filling = requestAnimationFrame(fill)
    else fill()
  }

  function report() {
    const isSame = reading?.row === reported?.row && reading?.words?.block === reported?.words?.block &&
      reading?.words?.char === reported?.words?.char && Math.abs((reading?.offset ?? 0) - (reported?.offset ?? 0)) < 1
    if (!isMoved || isSame) return
    isMoved = false
    reported = reading
    onRead(reading)
  }
  root.addEventListener('scroll', () => {
    settle.notice()
    askOlder()
  })
  function keepPlace() {
    settle.notice()
    if (settle.isActive || settle.isHeld) return
    if (reading && isPlaced) goTo(reading)
    else if (!reading) follow()
  }
  root.addEventListener('scrollend', report)
  // A card can be filled while it is still off the screen, where every part has only its expected height.
  column.addEventListener('contentvisibilityautostatechange', (event) => {
    if (!(event as Event & { skipped: boolean }).skipped) keepPlace()
  })
  column.addEventListener(pictureShown, keepPlace)
  read(undefined)

  function toEnd() {
    read(undefined)
    isMoved = true
    report()
    gap = 0
    follow()
  }
  return {
    root, update, toEnd,
    /** The connection is back. */
    reconnected() { readBrokenPictures(column) },
    /** The card is hidden. It can be taken out of the page, and is not always told when it is put back. */
    leave() { isAway = true },
    /** The card is shown again or has another size. */
    restore() {
      isAway = true
      comeBack()
      if (!isAway) askOlder()
    },
    dispose() {
      cancelAnimationFrame(filling)
      settle.dispose()
      report()
    },
  }
}

export function currentActivity(state: ChatState) {
  if (state.session.connection !== 'oa:ready') return ''
  if (state.composer.stopping) return '正在停止…'
  if (state.requests.pending.length) return '等你在下面处理'
  if (working(state)) return '工作中 ···'
  if (state.timeline.turn?.type === 'turn_failed') return '本轮失败 · ' + state.timeline.turn.error
  if (state.timeline.turn?.type === 'turn_canceled') return '已停止'
  if (state.session.agent?.status === 'error') return '本轮失败'
  return ''
}
