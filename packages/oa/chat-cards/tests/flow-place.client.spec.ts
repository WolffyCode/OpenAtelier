// Laying a flowchart out: nothing runs through a block, the longest way stands straight, and words stay readable.
import { describe, expect, it } from 'vitest'
import { placeFlow, type PlacedFlow, type Point } from '../src/client/cards/flow/place.ts'
import { readFlow } from '../src/client/cards/flow/read.ts'

const SEARCH = `flowchart TD
type([你打字]) --> has{有字吗}
has -->|有| filter[过滤数据]
has -->|没有| back[还原整棵树]
filter --> found{找到了吗}
found -->|有| parents[带上文件夹]
found -->|没有| none([说“没找到”])
parents --> draw([画出来])
back --> draw`
const RELEASE = `flowchart TD
s0([改完合进来]) --> s1[查类型] --> s2{跑测试}
s2 -->|没过| fix[回去修]
s2 -->|过了| s3[打包] --> s4[签名] --> s5[送苹果公证] --> s6{装上试一遍}
s6 -->|过了| s7([发出去])
s6 -->|没过| fix
fix --> s0`
const REQUEST = `flowchart TD
in([收到请求]) --> kind{哪一种}
kind -->|读| read[查缓存]
kind -->|写| write[校验]
kind -->|删| del[确认权限]
kind -->|别的| no([退回])
read --> hit{命中吗}
hit -->|是| out([返回])
hit -->|否| db[读数据库]
db --> fill[写进缓存] --> out
write --> ok{合法吗}
ok -->|是| save[落库]
ok -->|否| no
save --> clear[清缓存] --> out
del --> save`
const BUILD = `flowchart TD
a([开始]) --> b[读配置] --> c{有缓存吗}
c -->|有| d[用缓存]
c -->|没有| e[扫目录] --> f[解析文件] --> g{解析成功吗}
g -->|否| h[记下错误] --> i{还有文件吗}
g -->|是| j[建索引] --> i
i -->|有| f
i -->|没有| k[写缓存] --> l[算依赖] --> m{有环吗}
d --> l
m -->|有| n[报环在哪] --> z([停下])
m -->|没有| o[排顺序] --> p[并行构建] --> q{都成了吗}
q -->|没有| r[重试失败的] --> p
q -->|成了| s[打包] --> t[签名] --> u[上传] --> v{传完了吗}
v -->|没有| u
v -->|完了| w([发通知])`

const WIDTH = 138
function lay(code: string): PlacedFlow {
  const reading = readFlow(code)
  if (reading.kind !== 'graph') throw new Error(JSON.stringify(reading))
  return placeFlow(reading.graph, () => WIDTH)
}
const middleOf = ({ nodes }: PlacedFlow, id: string): number => {
  const node = nodes.find(candidate => candidate.id === id)
  if (node === undefined) throw new Error(`no block ${id}`)
  return node.x + node.width / 2
}
const stretches = (points: readonly Point[]) => points.slice(1).map((b, index) => {
  const a = points[index] ?? b
  return { left: Math.min(a.x, b.x), right: Math.max(a.x, b.x), top: Math.min(a.y, b.y), bottom: Math.max(a.y, b.y) }
})

describe.each([['a search', SEARCH], ['a release with a way back', RELEASE], ['many branches', REQUEST], ['two dozen blocks', BUILD]])('%s', (_name, code) => {
  const flow = lay(code)

  it('leads square lines around the blocks, and none across another', () => {
    const problems: string[] = []
    for (const [index, { edge, points }] of flow.edges.entries()) {
      expect(points.length).toBeGreaterThan(1)
      for (const part of stretches(points)) {
        expect(part.left === part.right || part.top === part.bottom).toBe(true)
        for (const { id, x, y, width, height } of flow.nodes) {
          if (part.right > x + 1 && part.left < x + width - 1 && part.bottom > y + 1 && part.top < y + height - 1) problems.push(`${edge.from}>${edge.to} through ${id}`)
        }
        for (const other of flow.edges.slice(index + 1)) {
          if (other.edge.from === edge.from || other.edge.to === edge.to) continue
          for (const met of stretches(other.points)) {
            const isMet = Math.min(part.right, met.right) - Math.max(part.left, met.left) > -5
              && Math.min(part.bottom, met.bottom) - Math.max(part.top, met.top) > -5
            if (isMet) problems.push(`${edge.from}>${edge.to} meets ${other.edge.from}>${other.edge.to}`)
          }
        }
      }
    }
    expect(problems).toEqual([])
  })

  it('keeps every block apart, and everything inside', () => {
    for (const [index, one] of flow.nodes.entries()) {
      expect(one.x >= 0 && one.y >= 0 && one.x + one.width <= flow.width && one.y + one.height <= flow.height).toBe(true)
      for (const two of flow.nodes.slice(index + 1)) {
        expect(Math.abs(one.x - two.x) >= WIDTH || Math.abs(one.y - two.y) >= one.height).toBe(true)
      }
    }
    const words = flow.edges.filter(({ edge }) => edge.label !== '')
    const covered = words.flatMap((one, index) => words.slice(index + 1)
      .filter(two => Math.abs(one.label.x - two.label.x) <= 18 && Math.abs(one.label.y - two.label.y) <= 14)
      .map(two => [one.edge.label, one.label, two.edge.label, two.label]))
    expect(covered).toEqual([])
  })
})

it('stands the longest way straight, also when another was written first', () => {
  const release = lay(RELEASE)
  expect(new Set(['s0', 's1', 's2', 's3', 's4', 's5', 's6', 's7'].map(id => middleOf(release, id))).size).toBe(1)
  const build = lay(BUILD)
  expect(new Set('abcefghiklmopqstuvw'.split('').map(id => middleOf(build, id))).size).toBe(1)
})

it('puts a branch on the other side when one side is taken', () => {
  const search = lay(SEARCH)
  const trunk = middleOf(search, 'draw')
  expect((middleOf(search, 'back') - trunk) * (middleOf(search, 'none') - trunk)).toBeLessThan(0)
})

it('lays out a block that leads to itself, blocks without lines, and one alone', () => {
  const { nodes, edges } = lay('flowchart TD\nA --> A\nB\nC --> B')
  expect(nodes).toHaveLength(3)
  expect(edges[0]?.points).toHaveLength(4)
  expect(lay('flowchart TD\nA')).toMatchObject({ width: WIDTH + 44, height: 88 })
})
