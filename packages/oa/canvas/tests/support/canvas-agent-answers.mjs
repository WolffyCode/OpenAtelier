/** What the stand-in for Claude writes for `scenario-blocks`: a file before and after it changed it, and each kind of block a reply can hold. */

export const treeBefore = 'export function visibleNodes(root: TreeNode) {\n  return flatten(root)\n}\n'
export const treeAfter = "export function visibleNodes(root: TreeNode) {\n  const nodes = flatten(root) // 先摊平\n  return nodes.filter(node => node.name !== '')\n}\n"

const sampleCode = `export function filterTree(nodes: TreeNode[], query: string): TreeNode[] {
  const keep = new Set<string>() // 命中的和它们的上级
  for (const node of nodes) {
    if (!node.name.includes(query)) continue
    keep.add(node.id)
  }
  return nodes.filter(node => keep.has(node.id))
}`
const longCode = Array.from({ length: 30 }, (_, index) => `const row${index + 1}: number = ${index + 1}`).join('\n')
export const blocks = ['核心就这几行：', '```typescript', sampleCode, '```', '整个文件是这样：', '```typescript', longCode, '```',
  '这条任务现在是这样：', '```json', JSON.stringify({ id: 'UI-128', done: false, estimate: 3, labels: ['tree'] }, null, 2), '```',
  '改这一处就行：', '```diff', '--- a/tree.ts\n+++ b/tree.ts\n@@ -1,3 +1,4 @@\n export function visibleNodes(root: TreeNode[]) {\n-  return flatten(root)\n+  const nodes = flatten(root)\n+  return nodes\n }', '```',
  '跟原来的写法比：', '', '| 节点数 | 藏 DOM | 数据层过滤 | 快了 |', '|---|---|---|---|', '| 1,000 | 8 毫秒 | 1 毫秒 | 8 倍 |', '| 5,000 | 41 毫秒 | 5 毫秒 | 8.2 倍 |', '| 10,000 | 86 毫秒 | 9 毫秒 | 9.6 倍 |', '',
  '时间花在这几步：', '', '| 步骤 | 用时 |', '|---|---|', '| 摊平 | 12 毫秒 |', '| 过滤 | 5 毫秒 |', '| 画出来 | 24 毫秒 |', '',
  '![目录树](./tree.png)', '',
  'blocks written'].join('\n')
