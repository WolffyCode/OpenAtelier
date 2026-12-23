// Reading mermaid's flowcharts: what agents write, what is broken, and what is no flowchart.
import { expect, it } from 'vitest'
import { FLOW_LIMITS, readFlow, type FlowGraph } from '../src/client/cards/flow/read.ts'

function graphOf(code: string, isWriting = false): FlowGraph {
  const reading = readFlow(code, isWriting)
  if (reading.kind !== 'graph') throw new Error(JSON.stringify(reading))
  return reading.graph
}
const linesOf = (code: string, isWriting = false) =>
  graphOf(code, isWriting).edges.map(({ from, to, label, isDashed }) => `${from}${isDashed ? '-.' : '-'}${label}>${to}`)
const blocksOf = (code: string) => graphOf(code).nodes.map(({ name, kind }) => [name, kind])

const BROKEN = 'flowchart TD\n  type[你打字] --> has{有字吗}\n  has -->|有| filter[过滤数据]\n  filter --> found{找到了吗'

it('reads blocks, lines and what the agent says of them', () => {
  const code = [
    'flowchart TD', '  type([你打字]) --> has{有字吗}', '  has -->|有| filter[过滤数据]', '  has -- 没有 --> back([还原整棵树])',
    '  %% oa {"title":"搜一次怎么走"}', '  %% oa {"id":"filter","text":"9 毫秒","file":"src/f.ts","line":27}',
    '  %% oa {"id":"has","kind":"nonsense","line":3}', '  %% oa {"id":"type", broken}',
  ].join('\n')
  const { title, nodes } = graphOf(code)
  expect(title).toBe('搜一次怎么走')
  expect(nodes).toEqual([
    { id: 'type', name: '你打字', kind: 'start' }, { id: 'has', name: '有字吗', kind: 'ask' },
    { id: 'filter', name: '过滤数据', kind: 'work', note: '9 毫秒', file: 'src/f.ts', line: 27 }, { id: 'back', name: '还原整棵树', kind: 'end' },
  ])
  expect(linesOf(code)).toEqual(['type->has', 'has-有>filter', 'has-没有>back'])
})

it('reads every way of writing a line', () => {
  expect(linesOf('graph LR; A-->B-->C; A & B ==> D; A -. maybe .-> C; C ~~~ D; B --- D; A <--> D; A--oB; A e1@--> C'))
    .toEqual(['A->B', 'B->C', 'A->D', 'B->D', 'A-.maybe>C', 'B->D', 'A->D', 'A->B', 'A->C'])
  expect(linesOf('---\ntitle: 名字\n---\nflowchart TD\nA---->B\nA -.-> B\nA --x C\nA --long text here--> C'))
    .toEqual(['A->B', 'A-.>B', 'A->C', 'A-long text here>C'])
  expect(linesOf('flowchart TD\nmy-node --> other.node\nend1 --> endpoint\nclassify --> A'))
    .toEqual(['my-node->other.node', 'end1->endpoint', 'classify->A'])
})

it('reads every shape of a block, and passes over looks and groups', () => {
  expect(blocksOf(['flowchart', 'A["含 [括号] (和) #quot;引号#quot;"] --> B(["`**x**<br/>第二行`"])', 'B:::hot --> C[/斜/]', 'C --> D[\\反/]',
    'classDef hot fill:#f00', 'style A fill:#fff', 'subgraph one [组]', 'D --> E@{ shape: diam, label: "行吗" }', 'end', 'click A "x"', 'E --> F'].join('\n')))
    .toEqual([['含 [括号] (和) "引号"', 'work'], ['x 第二行', 'work'], ['斜', 'work'], ['反', 'work'], ['行吗', 'ask'], ['F', 'work']])
})

it('says which line is broken and what is missing there', () => {
  expect(readFlow(BROKEN)).toEqual({ kind: 'broken', problem: { line: 4, reason: 'unclosed', expected: '}' } })
  expect(readFlow('flowchart TD\nA -->|有 B')).toEqual({ kind: 'broken', problem: { line: 2, reason: 'unclosed', expected: '|' } })
  expect(readFlow('flowchart TD\nA["有 --> B')).toEqual({ kind: 'broken', problem: { line: 2, reason: 'unclosed', expected: '"' } })
  expect(readFlow('flowchart TD\nA -->')).toMatchObject({ kind: 'broken', problem: { line: 2, reason: 'unread' } })
  expect(readFlow('flowchart TD\n')).toMatchObject({ kind: 'broken', problem: { reason: 'empty' } })
})

it('draws as far as it is written', () => {
  expect(linesOf(BROKEN, true)).toEqual(['type->has', 'has-有>filter'])
  expect(readFlow('flowchart TD', true)).toEqual({ kind: 'other' })
})

it('leaves other diagrams and too large ones alone', () => {
  for (const code of ['sequenceDiagram\nA->>B: x', 'graphql { a }', 'stateDiagram-v2\n[*] --> A', '']) expect(readFlow(code)).toEqual({ kind: 'other' })
  const chain = (count: number) => 'flowchart TD\n' + Array.from({ length: count }, (_, index) => `a${String(index)} --> a${String(index + 1)}`).join('\n')
  expect(readFlow(chain(FLOW_LIMITS.nodes - 1)).kind).toBe('graph')
  expect(readFlow(chain(FLOW_LIMITS.nodes))).toEqual({ kind: 'too-large' })
  expect(readFlow('flowchart TD\n' + 'x'.repeat(FLOW_LIMITS.code))).toEqual({ kind: 'too-large' })
})
