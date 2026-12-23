/** Places the blocks of a flowchart and leads its lines: down the page, square, and around the blocks. */
import { Graph, layout } from '@dagrejs/dagre'
import type { FlowEdge, FlowGraph } from './read.ts'

/** A point in the picture's own pixels. */
export interface Point { readonly x: number; readonly y: number }

/** A block's place, by its top left corner. */
export interface PlacedNode extends Point { readonly id: string; readonly width: number; readonly height: number }

/** A line's corners from block to block, and where its words stand. */
export interface PlacedEdge { readonly edge: FlowEdge; readonly points: readonly Point[]; readonly label: Point }

/** The picture laid out. */
export interface PlacedFlow {
  readonly width: number
  readonly height: number
  readonly nodes: readonly PlacedNode[]
  readonly edges: readonly PlacedEdge[]
}

interface Segment { readonly a: Point; readonly b: Point; readonly edge: number }

const NODE_HEIGHT = 44
const GAP_X = 34
const GAP_Y = 40
const PAD = 22
/** Between a block and a line that passes it, and between two lines side by side. */
const CLEAR = 13
/** Heights in the gap between two rows a line can turn at. */
const TRACKS = [GAP_Y / 2, GAP_Y / 2 - 9, GAP_Y / 2 + 9]
/** Closer than this, two lines look as if they met. */
const TOUCH = 7
/** Between the outermost block and the first line around everything. */
const OUTSIDE = 26
/** What a line pays for: passing through a block, running along another line, crossing one, each corner. */
const COST = { block: 100_000, along: 4000, cross: 500, corner: 40, back: 600 } as const

/** The lines that lead back up, found by walking from the first block on. */
function backEdges({ nodes, edges }: FlowGraph): ReadonlySet<FlowEdge> {
  const out = Map.groupBy(edges, edge => edge.from)
  const state = new Map<string, 'open' | 'done'>()
  const back = new Set<FlowEdge>()
  const walk = (id: string): void => {
    state.set(id, 'open')
    for (const edge of out.get(id) ?? []) {
      const seen = state.get(edge.to)
      if (seen === 'open') back.add(edge)
      else if (seen === undefined) walk(edge.to)
    }
    state.set(id, 'done')
  }
  const withWayIn = new Set(edges.map(edge => edge.to))
  for (const { id } of [...nodes.filter(node => !withWayIn.has(node.id)), ...nodes]) if (!state.has(id)) walk(id)
  return back
}

const key = (value: number): number => Math.round(value * 2) / 2

/**
 * The blocks as columns from top to bottom. The first is the longest way through the picture, each later one the longest way
 * through what is left, so the picture has one straight trunk and short ways beside it.
 */
function columnsOf({ nodes, edges }: FlowGraph, back: ReadonlySet<FlowEdge>, rowOf: ReadonlyMap<string, number>): string[][] {
  const left = new Set(nodes.map(({ id }) => id))
  const columns: string[][] = []
  const below = [...nodes].sort((one, two) => (rowOf.get(two.id) ?? 0) - (rowOf.get(one.id) ?? 0))
  while (left.size > 0) {
    // From the bottom up: how many blocks still follow each one, and by which way.
    const best = new Map<string, { length: number; next: string | undefined }>()
    for (const { id } of below) {
      if (!left.has(id)) continue
      let found: { length: number; next: string | undefined } = { length: 1, next: undefined }
      for (const edge of edges) {
        if (edge.from !== id || back.has(edge) || !left.has(edge.to)) continue
        const length = (best.get(edge.to)?.length ?? 0) + 1
        // Of two as long, the one written first.
        if (length > found.length) found = { length, next: edge.to }
      }
      best.set(id, found)
    }
    // Of two as long, the one that starts higher up, then the one written first.
    const start = nodes.filter(({ id }) => left.has(id)).reduce((long, { id }) => {
      const [a, b] = [best.get(long)?.length ?? 0, best.get(id)?.length ?? 0]
      return b > a || (b === a && (rowOf.get(id) ?? 0) < (rowOf.get(long) ?? 0)) ? id : long
    }, nodes.find(({ id }) => left.has(id))?.id ?? '')
    const column: string[] = []
    for (let id: string | undefined = start; id !== undefined; id = best.get(id)?.next) column.push(id)
    for (const id of column) left.delete(id)
    columns.push(column)
  }
  return columns
}

/** The row of each block, as dagre finds it. */
function rowsOf({ nodes, edges }: FlowGraph, back: ReadonlySet<FlowEdge>, widthOf: (id: string) => number): Map<string, number> {
  const graph = new Graph({ multigraph: true })
  graph.setGraph({ rankdir: 'TB', nodesep: GAP_X, edgesep: CLEAR, ranksep: GAP_Y })
  graph.setDefaultEdgeLabel(() => ({}))
  for (const { id } of nodes) graph.setNode(id, { width: widthOf(id), height: NODE_HEIGHT })
  const waysOut = Map.groupBy(edges, edge => edge.from)
  for (const [index, edge] of edges.entries()) {
    if (back.has(edge) || edge.from === edge.to) continue
    // What a decision leads to stands right below it, and rather further from what comes after.
    graph.setEdge(edge.from, edge.to, { weight: (waysOut.get(edge.from)?.length ?? 0) > 1 ? 3 : 1 }, String(index))
  }
  layout(graph)
  const levels = nodes.map(({ id }) => [id, Math.round((graph.node(id) as { y: number }).y)] as const)
  const order = [...new Set(levels.map(([, y]) => y))].sort((one, two) => one - two)
  return new Map(levels.map(([id, y]) => [id, order.indexOf(y)]))
}

/**
 * The lane of each column, the trunk's being 0. A column stands beside the one it belongs to, on whichever side is free that
 * near, and on the side with less in it when both are, which keeps the trunk in the middle.
 */
function lanesOf({ edges }: FlowGraph, columns: readonly (readonly string[])[], rowOf: ReadonlyMap<string, number>): Map<string, number> {
  const laneOf = new Map<string, number>()
  const held = new Set<string>()
  const weight = { left: 0, right: 0 }
  const row = (id: string): number => rowOf.get(id) ?? 0
  const hold = (column: readonly string[], lane: number): void => {
    for (const id of column) laneOf.set(id, lane)
    for (const id of column) held.add(`${String(lane)} ${String(row(id))}`)
    if (lane !== 0) weight[lane < 0 ? 'left' : 'right'] += column.length
  }
  // What touches a placed column goes next, the highest first, so that nobody is placed before what they belong to.
  const waiting = [...columns]
  while (waiting.length > 0) {
    const touches = (column: readonly string[]): number[] => edges.flatMap(({ from, to }) => {
      if (column.includes(from) && laneOf.has(to)) return [laneOf.get(to) ?? 0]
      return column.includes(to) && laneOf.has(from) ? [laneOf.get(from) ?? 0] : []
    })
    const ready = waiting.filter(column => laneOf.size === 0 || touches(column).length > 0)
    const column = (ready.length > 0 ? ready : waiting).reduce((high, next) => row(next[0] ?? '') < row(high[0] ?? '') ? next : high)
    waiting.splice(waiting.indexOf(column), 1)
    if (laneOf.size === 0) {
      hold(column, 0)
      continue
    }
    const near = touches(column)
    const isFree = (lane: number): boolean => column.every(id => !held.has(`${String(lane)} ${String(row(id))}`))
    const far = (lane: number): number => near.reduce((sum, other) => sum + Math.abs(lane - other), 0)
    const options = Array.from({ length: 2 * columns.length + 1 }, (_, index) => index - columns.length).filter(isFree)
    hold(column, options.reduce((best, lane) => {
      const [a, b] = [far(best) + Math.abs(best), far(lane) + Math.abs(lane)]
      if (a !== b) return b < a ? lane : best
      return (lane > 0) === (weight.right <= weight.left) ? lane : best
    }, options[0] ?? 0))
  }
  return laneOf
}

/** Columns that may be moved: more would take longer than the picture is worth waiting for. */
const MOST_MOVED = 14
/** What a crossing is worth in lanes of detour. */
const CROSSING = 4

/**
 * Move columns to other lanes, or two into each other's, as long as that leaves fewer lines crossing.
 * Lines are taken as straight for this, which tells crossings apart well enough and takes no time.
 */
function settleLanes(
  { edges }: FlowGraph, columns: readonly (readonly string[])[], rowOf: ReadonlyMap<string, number>, lanes: Map<string, number>,
): void {
  const row = (id: string): number => rowOf.get(id) ?? 0
  const lane = (id: string): number => lanes.get(id) ?? 0
  const loose = columns.slice(1)
  if (loose.length > MOST_MOVED) return
  const isTaken = (): boolean => new Set([...lanes].map(([id, at]) => `${String(at)} ${String(row(id))}`)).size < lanes.size
  const price = (): number => {
    if (isTaken()) return Infinity
    const lines = edges.map(({ from, to }) => row(from) <= row(to) ? [from, to] as const : [to, from] as const)
    const reach = lines.reduce((sum, [a, b]) => sum + Math.abs(lane(a) - lane(b)), 0)
    let cost = reach + Math.abs(Math.max(...lanes.values()) + Math.min(...lanes.values()))
    for (const [index, [a, b]] of lines.entries()) {
      // A line that has to pass a block takes a detour.
      for (const [id, at] of lanes) {
        if (row(id) <= row(a) || row(id) >= row(b)) continue
        const x = lane(a) + (lane(b) - lane(a)) * (row(id) - row(a)) / (row(b) - row(a))
        if (Math.abs(x - at) < 0.3) cost += 2
      }
      for (const [c, d] of lines.slice(index + 1)) {
        if (a === c || b === d || a === d || b === c) continue
        const [top, bottom] = [Math.max(row(a), row(c)), Math.min(row(b), row(d))]
        if (top >= bottom) continue
        const at = (one: string, two: string, y: number): number =>
          lane(one) + (lane(two) - lane(one)) * (y - row(one)) / (row(two) - row(one))
        if ((at(a, b, top) - at(c, d, top)) * (at(a, b, bottom) - at(c, d, bottom)) < 0) cost += CROSSING
      }
    }
    return cost
  }
  const put = (column: readonly string[], at: number): void => { for (const id of column) lanes.set(id, at) }
  let best = price()
  for (let isBetter = true; isBetter;) {
    isBetter = false
    for (const [index, one] of loose.entries()) {
      const home = lane(one[0] ?? '')
      const [low, high] = [Math.min(...lanes.values()) - 1, Math.max(...lanes.values()) + 1]
      const moves: (() => void)[] = Array.from({ length: high - low + 1 }, (_, step) => () => { put(one, low + step) })
      const swaps = loose.slice(index + 1).map(two => () => {
        put(one, lane(two[0] ?? ''))
        put(two, home)
      })
      for (const move of [...moves, ...swaps]) {
        const before = new Map(lanes)
        move()
        const cost = price()
        if (cost < best) {
          best = cost
          isBetter = true
          break
        }
        for (const [id, at] of before) lanes.set(id, at)
      }
    }
  }
}

function placeNodes(graph: FlowGraph, back: ReadonlySet<FlowEdge>, widthOf: (id: string) => number): PlacedNode[] {
  const rowOf = rowsOf(graph, back, widthOf)
  const columns = columnsOf(graph, back, rowOf)
  const laneOf = lanesOf(graph, columns, rowOf)
  settleLanes(graph, columns, rowOf, laneOf)
  // A lane is as wide as the widest block in it.
  const lanes = [...new Set(laneOf.values())].sort((one, two) => one - two)
  const middles = new Map<number, number>()
  let x = 0
  for (const lane of lanes) {
    const width = Math.max(...graph.nodes.filter(({ id }) => laneOf.get(id) === lane).map(({ id }) => widthOf(id)))
    middles.set(lane, x + width / 2)
    x += width + GAP_X
  }
  return graph.nodes.map(({ id }) => {
    const width = widthOf(id)
    const middle = middles.get(laneOf.get(id) ?? 0) ?? 0
    return { id, x: key(middle - width / 2), y: (rowOf.get(id) ?? 0) * (NODE_HEIGHT + GAP_Y), width, height: NODE_HEIGHT }
  })
}

const isUpright = ({ a, b }: Segment): boolean => a.x === b.x

function segmentsOf(points: readonly Point[], edge: number): Segment[] {
  return points.slice(1).map((b, index) => ({ a: points[index] as Point, b, edge }))
}

/** Leaves out corners that turn nowhere. */
function tidy(points: readonly Point[]): Point[] {
  const kept: Point[] = []
  for (const point of points) {
    const [before, last] = [kept.at(-2), kept.at(-1)]
    if (last !== undefined && last.x === point.x && last.y === point.y) continue
    const isStraight = before !== undefined && last !== undefined
      && ((before.x === last.x && last.x === point.x) || (before.y === last.y && last.y === point.y))
    if (isStraight) kept.pop()
    kept.push(point)
  }
  return kept
}

class Router {
  private readonly drawn: Segment[] = []
  private readonly byId: ReadonlyMap<string, PlacedNode>
  private readonly lanes: number[]
  private readonly left: number
  private readonly right: number
  constructor(private readonly nodes: readonly PlacedNode[], private readonly edges: readonly FlowEdge[]) {
    this.byId = new Map(nodes.map(node => [node.id, node]))
    this.left = Math.min(...nodes.map(node => node.x))
    this.right = Math.max(...nodes.map(node => node.x + node.width))
    const beside = nodes.flatMap(({ x, width }) => [x + width / 2, x - CLEAR, x + width + CLEAR, x - GAP_X / 2, x + width + GAP_X / 2])
    const around = Array.from({ length: 6 }, (_, index) => OUTSIDE + index * CLEAR).flatMap(out => [this.left - out, this.right + out])
    this.lanes = [...new Set([...beside, ...around].map(key))]
  }

  /** The cheapest way for a line past what is there already. */
  lead(index: number, isBack: boolean): Point[] {
    const edge = this.edges[index] as FlowEdge
    const [from, to] = [this.byId.get(edge.from) as PlacedNode, this.byId.get(edge.to) as PlacedNode]
    let best: { cost: number; points: Point[] } | undefined
    const ways = from === to ? this.loops(from) : [...this.ways(from, to)]
    const priced = ways.map(points => ({ points, least: this.leastCost(points, isBack) })).sort((one, two) => one.least - two.least)
    for (const { points, least } of priced) {
      // No later one can be cheaper than what it costs by itself.
      if (best !== undefined && least >= best.cost) break
      const cost = least + this.costAmong(points, index, from, to, (best?.cost ?? Infinity) - least)
      if (best === undefined || cost < best.cost) best = { cost, points }
    }
    const points = best?.points ?? []
    this.drawn.push(...segmentsOf(points, index))
    return points
  }

  private loops({ x, y, width, height }: PlacedNode): Point[][] {
    const right = x + width
    const [upper, lower] = [y + height / 2 - 8, y + height / 2 + 8]
    return [[{ x: right, y: upper }, { x: right + CLEAR, y: upper }, { x: right + CLEAR, y: lower }, { x: right, y: lower }]]
  }

  /** Every way out of one block, along a lane, into the other: by a side, or by the bottom and the top. */
  private* ways(from: PlacedNode, to: PlacedNode): Generator<Point[]> {
    const [fx, tx] = [from.x + from.width / 2, to.x + to.width / 2]
    const bottom = { x: fx, y: from.y + from.height }
    const top = { x: tx, y: to.y }
    const sideOf = (node: PlacedNode, lane: number): Point[] => {
      const y = node.y + node.height / 2
      if (lane < node.x) return [{ x: node.x, y }]
      return lane > node.x + node.width ? [{ x: node.x + node.width, y }] : []
    }
    for (const lane of this.lanes) {
      const outs = sideOf(from, lane).map(side => [side, { x: lane, y: side.y }])
      const ins = sideOf(to, lane).map(side => [{ x: lane, y: side.y }, side])
      if (lane === fx) outs.push([bottom])
      else outs.push(...TRACKS.map(track => [bottom, { x: fx, y: bottom.y + track }, { x: lane, y: bottom.y + track }]))
      if (lane === tx) ins.push([top])
      else ins.push(...TRACKS.map(track => [{ x: lane, y: top.y - track }, { x: tx, y: top.y - track }, top]))
      for (const out of outs) for (const into of ins) yield tidy([...out, ...into])
    }
  }

  /** What a way costs by its length and corners alone. */
  private leastCost(points: readonly Point[], isBack: boolean): number {
    let cost = (points.length - 2) * COST.corner
    // A line back up goes around everything, so that it is told from the ways on.
    if (isBack && !points.some(({ x }) => x < this.left || x > this.right)) cost += COST.back
    for (const { a, b } of segmentsOf(points, 0)) cost += Math.abs(a.x - b.x) + Math.abs(a.y - b.y)
    return cost
  }

  /** What a way costs on top for the blocks and lines in it; no further than a limit. */
  private costAmong(points: readonly Point[], index: number, from: PlacedNode, to: PlacedNode, limit: number): number {
    let cost = 0
    const edge = this.edges[index] as FlowEdge
    for (const segment of segmentsOf(points, index)) {
      const { a, b } = segment
      for (const node of this.nodes) {
        const isEnd = node === from || node === to
        const [beside, above] = isEnd ? [-1, -1] : [CLEAR - 2, 5]
        const isClear = Math.max(a.x, b.x) <= node.x - beside || Math.min(a.x, b.x) >= node.x + node.width + beside
          || Math.max(a.y, b.y) <= node.y - above || Math.min(a.y, b.y) >= node.y + node.height + above
        if (!isClear) cost += COST.block
      }
      if (cost >= limit) return cost
      for (const other of this.drawn) {
        const met = this.edges[other.edge] as FlowEdge
        // Lines out of one block or into one may run together there.
        const isKin = met.to === edge.to || met.from === edge.from
        const [isUp, isOtherUp] = [isUpright(segment), isUpright(other)]
        const reach = { x: [Math.min(a.x, b.x), Math.max(a.x, b.x)], y: [Math.min(a.y, b.y), Math.max(a.y, b.y)] } as const
        const past = {
          x: [Math.min(other.a.x, other.b.x), Math.max(other.a.x, other.b.x)],
          y: [Math.min(other.a.y, other.b.y), Math.max(other.a.y, other.b.y)],
        } as const
        // How deep the two reach into each other on either axis; below zero they are that far apart.
        const deep = (axis: 'x' | 'y'): number => Math.min(reach[axis][1], past[axis][1]) - Math.max(reach[axis][0], past[axis][0])
        const [across, down] = [deep('x'), deep('y')]
        const isNear = across > -TOUCH && down > -TOUCH
        if (!isNear) continue
        if (isUp === isOtherUp) {
          const isSameLine = (isUp ? across : down) === 0
          if (!(isKin && isSameLine)) cost += COST.along
          continue
        }
        const [flat, up] = isUp ? [past.x, reach.x] : [reach.x, past.x]
        const [level, tall] = isUp ? [past.y, reach.y] : [reach.y, past.y]
        const isThrough = up[0] - flat[0] >= TOUCH && flat[1] - up[0] >= TOUCH && level[0] - tall[0] >= TOUCH && tall[1] - level[0] >= TOUCH
        // Two lines that meet at a corner read as one.
        if (isThrough) cost += COST.cross
        else if (!isKin) cost += COST.along
      }
      if (cost >= limit) return cost
    }
    return cost
  }
}

/** Room a line's words take, by what they are: wide letters count double. */
function sizeOfWords(label: string): { readonly width: number; readonly height: number } {
  const letters = Array.from(label).reduce((sum, letter) => sum + (letter.charCodeAt(0) > 0x2E7F ? 13 : 7), 0)
  return { width: letters + 14, height: 20 }
}

/** Places for the words of all lines: on a stretch that is the line's own, near its start, clear of blocks and of other words. */
function placeLabels(edges: readonly FlowEdge[], routes: ReadonlyMap<number, readonly Point[]>, nodes: readonly PlacedNode[]): Point[] {
  const drawn = [...routes].flatMap(([index, points]) => segmentsOf(points, index))
  const taken: { readonly x: number; readonly y: number; readonly width: number; readonly height: number }[] = nodes.map(
    ({ x, y, width, height }) => ({ x: x + width / 2, y: y + height / 2, width, height }))
  return edges.map(({ label }, index) => {
    const points = routes.get(index) ?? []
    const words = sizeOfWords(label)
    let best = { cost: Infinity, x: points[0]?.x ?? 0, y: points[0]?.y ?? 0 }
    let walked = 0
    for (const segment of label === '' ? [] : segmentsOf(points, index)) {
      const { a, b } = segment
      const isUp = isUpright(segment)
      const length = Math.abs(a.x - b.x) + Math.abs(a.y - b.y)
      const half = (isUp ? words.height : words.width) / 2
      for (let at = Math.min(half + 2, length / 2); at <= Math.max(length - half - 6, length / 2); at += 6) {
        for (const shift of [0, words.width / 2 + 3, -words.width / 2 - 3]) {
          const spot = {
            x: a.x + Math.sign(b.x - a.x) * at + (isUp ? shift : 0),
            y: a.y + Math.sign(b.y - a.y) * at + (isUp ? 0 : Math.sign(shift) * 14),
          }
          const isOnOther = drawn.some(other => other.edge !== index
          && spot.x + words.width / 2 > Math.min(other.a.x, other.b.x) && spot.x - words.width / 2 < Math.max(other.a.x, other.b.x)
          && spot.y + words.height / 2 > Math.min(other.a.y, other.b.y) && spot.y - words.height / 2 < Math.max(other.a.y, other.b.y))
          const hidden = taken.filter(({ x, y, width, height }) =>
            Math.abs(x - spot.x) < (width + words.width) / 2 && Math.abs(y - spot.y) < (height + words.height) / 2).length
          // Upright stretches carry words best: the line goes on above and below them.
          const cost = walked + at + (isUp ? 0 : 60) + (isOnOther ? 400 : 0) + hidden * COST.block
          const score = cost + (shift === 0 ? 0 : 800)
          if (score < best.cost) best = { cost: score, ...spot }
        }
      }
      walked += length
    }
    if (label !== '') taken.push({ x: best.x, y: best.y, ...words })
    return { x: best.x, y: best.y }
  })
}

/**
 * Lay a flowchart out.
 * @param graph - its blocks and lines.
 * @param widthOf - how wide a block has to be for its name.
 * @returns places of everything, from a corner at 0, 0.
 */
export function placeFlow(graph: FlowGraph, widthOf: (id: string) => number): PlacedFlow {
  const back = backEdges(graph)
  const nodes = placeNodes(graph, back, widthOf)
  const router = new Router(nodes, graph.edges)
  const rowOf = new Map(nodes.map(({ id, y }) => [id, y]))
  const reach = ({ from, to }: FlowEdge): number => Math.abs((rowOf.get(to) ?? 0) - (rowOf.get(from) ?? 0))
  // Short ways first: they have the least to choose from. The ones back up go around what is there by then.
  const order = graph.edges.map((edge, index) => ({ edge, index })).sort((one, two) =>
    Number(back.has(one.edge)) - Number(back.has(two.edge)) || reach(one.edge) - reach(two.edge) || one.index - two.index)
  const routes = new Map(order.map(({ edge, index }) => [index, router.lead(index, back.has(edge))]))
  const labels = placeLabels(graph.edges, routes, nodes)
  const worded = graph.edges.flatMap(({ label }, index) => {
    const { width } = sizeOfWords(label)
    const { x, y } = labels[index] ?? { x: 0, y: 0 }
    return label === '' ? [] : [{ x: x - width / 2, y }, { x: x + width / 2, y }]
  })
  const blocks = nodes.flatMap(({ x, y, width, height }) => [{ x, y }, { x: x + width, y: y + height }])
  const all = [...blocks, ...[...routes.values()].flat(), ...worded]
  const [left, top] = [Math.min(...all.map(({ x }) => x)) - PAD, Math.min(...all.map(({ y }) => y)) - PAD]
  const moved = ({ x, y }: Point): Point => ({ x: x - left, y: y - top })
  return {
    width: Math.max(...all.map(({ x }) => x)) - left + PAD, height: Math.max(...all.map(({ y }) => y)) - top + PAD,
    nodes: nodes.map(node => ({ ...node, ...moved(node) })),
    edges: graph.edges.map((edge, index) => ({
      edge, points: (routes.get(index) ?? []).map(moved), label: moved(labels[index] ?? { x: 0, y: 0 }),
    })),
  }
}
