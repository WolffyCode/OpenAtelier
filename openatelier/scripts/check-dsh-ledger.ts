/** Check cumulative upstream edits and the commits that introduced them. */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join as joinPath, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ledger = 'openatelier/dsh-ledger.md'
const product = /^(?:openatelier\/|packages\/oa\/|apps\/desktop\/oa-icons\/|apps\/desktop-host\/openatelier\.patch\.yml$)/
const generated = /^(?:pnpm-lock\.yaml|docs\/(?:config|tool|persistence)-catalog(?:\.zh)?\.md|packages\/extensions\/cordis-client-runner\/src\/client\/slot-catalog\.ts|packages\/extensions\/cordis-host-runner\/src\/api-catalog\.ts|packages\/preset\/agent-preset\/skills\/dsh-doc\/references\/packages\.md)$/
const moved = '迁走'
const duplicateConfig = '.jscpd.json'
const migrationMethods = new Set(['整包替换', '局部迁出', '重写接手'])
const changeId = /^\d{4}-[\w-]+$/
const sections = new Set(['口子', '定制', '删除', '生成物', moved])

/**
 * The integrated alpha-2.0 commit and a reviewed commit from before that integration. Move both when alpha-2.0 is
 * merged again: the reference must be reviewed and independent of the lock being checked, or it would check itself.
 */
export const resolutionBaseline = {
  alpha: 'cab0bf14bc561bf1cea08dc18aa6c6a95093d20e',
  reviewed: '2cc4f6581bc2f0a4434722f96b64c9793c6bb637',
}

/**
 * 1224-models-D1 added two source paths to tsconfig.base.json without touching the ledger, and was merged into alpha-2.0
 * before anyone ran this check on it. Its history is shared, so the commit stays as it is; the user agreed on 2026-12-24 to
 * let this one through. Only the missing ledger change is forgiven: every other rule holds for it, and what it edits has to
 * be in the ledger under its change already. A later commit that forgets the ledger is corrected before it is merged.
 */
const mergedWithoutLedger = '2e61a95ce189ba72e2ccccba45f6af1f857ecb6a'

type Row = { id: string, path: string, section: string, line: string, lineNumber: number, copies?: string[] }
type Edit = { path: string, status: string }

/** Run a read-only Git query in the current repository.
 * @param args Git subcommand and arguments.
 * @returns Standard output without its final newline.
 */
export function git(...args: string[]): string {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).replace(/\n$/, '')
}

function edits(base: string, tree: string): Edit[] {
  const parts = git('diff', '--no-renames', '--name-status', '-z', base, tree, '--').split('\0')
  const result: Edit[] = []
  for (let index = 0; index < parts.length - 1; index += 2) {
    const status = parts[index]
    const path = parts[index + 1]
    if (!status || !path) throw new Error('Incomplete Git status record')
    result.push({ status, path })
  }
  return result
}

function readLedger(tree: string) {
  const text = git('show', `${tree}:${ledger}`)
  const base = /^上次合入的 DSH 提交：`([a-f0-9]{40})`$/m.exec(text)?.[1]
  if (!base) throw new Error('Missing upstream commit in ledger')
  let section = ''
  const rows: Row[] = []
  for (const [index, line] of text.split('\n').entries()) {
    const lineNumber = index + 1
    if (line.startsWith('## ')) section = line.slice(3)
    if (!sections.has(section) || !line.startsWith('| ') || line.startsWith('| 变更号 ')) continue
    const fields = line.split('|').map(field => field.trim().replace(/^`|`$/g, ''))
    if (section === moved) {
      if (line.startsWith('| 来源路径 |')) continue
      const [, path, method, destination, revision, files, id] = fields
      const copies = files === '无' ? [] : files?.split(', ').map(file => file.replace(/^`|`$/g, ''))
      if (fields.length !== 8 || !path || product.test(path) || !method || !migrationMethods.has(method)
        || !destination?.startsWith('@openatelier/') || !revision || !/^[a-f0-9]{8,40}$/.test(revision)
        || !copies || copies.some(file => !file || product.test(file)) || !id || !changeId.test(id)) {
        throw new Error(`Invalid migration row ${line}`)
      }
      rows.push({ id, path, section, line, lineNumber, copies })
      continue
    }
    const [, id, path, note] = fields
    if (!id || !changeId.test(id) || !path || !note || fields.length !== 5 || product.test(path)) {
      throw new Error(`Invalid ledger row ${line}`)
    }
    rows.push({ id, path, section, line, lineNumber })
  }
  return { base, rows }
}

function ignoredPaths(tree: string): string[] {
  const config = JSON.parse(git('show', `${tree}:${duplicateConfig}`)) as { ignore?: unknown }
  const paths = config.ignore
  if (!Array.isArray(paths) || paths.some(path => typeof path !== 'string') || new Set(paths).size !== paths.length) {
    throw new Error(`Invalid ignore list in ${duplicateConfig}`)
  }
  return paths as string[]
}

function checkCopies(tree: string, base: string, rows: Row[]) {
  const original = new Set(ignoredPaths(base))
  const additions = new Set(ignoredPaths(tree).filter(path => !original.has(path)))
  for (const row of rows) {
    if (!row.copies) continue
    for (const file of row.copies) {
      if (!additions.delete(file)) throw new Error(`Missing or repeated ignore for ${file}`)
      if (!git('ls-tree', '--name-only', tree, '--', `:(literal)${file}`)) throw new Error(`Unknown copied source ${file}`)
      if (!rows.some(entry => entry.section === '定制' && entry.path === duplicateConfig && entry.id === row.id)) {
        throw new Error(`Missing ${duplicateConfig} customization for ${row.id}`)
      }
    }
  }
  if (additions.size) throw new Error(`Unrecorded ignore: ${[...additions].join(', ')}`)
}

/**
 * Each row is written once. A union merge that meets the same row at two places of the two sides keeps both copies,
 * which the history checks cannot tell from one row, so the tree's ledger is read for exact repeats.
 * @param rows - the ledger rows of one tree, in file order.
 */
function checkUniqueRows(rows: Row[]) {
  const firstLineOf = new Map<string, number>()
  for (const row of rows) {
    const first = firstLineOf.get(row.line)
    if (first !== undefined) throw new Error(`Duplicate ledger row at line ${String(row.lineNumber)} (first at line ${String(first)}): ${row.line}`)
    firstLineOf.set(row.line, row.lineNumber)
  }
}

function matches(row: Row, edit: Edit) {
  if (row.section === moved) return false
  if (row.section === '删除') return edit.status === 'D' && (row.path.endsWith('/') ? edit.path.startsWith(row.path) : edit.path === row.path)
  return row.path === edit.path && edit.status !== 'D' && (row.section === '生成物') === generated.test(row.path)
}

/**
 * Check a commit of one parent by its subject, its files and its ledger rows.
 * @param commit - the commit's full hash.
 */
export function checkCommit(commit: string): void {
  const message = git('show', '-s', '--format=%B', commit)
  const upstream = message.startsWith('dsh:')
  const changed = edits(`${commit}^`, commit)
  const touched = changed.filter(edit => !product.test(edit.path) && !generated.test(edit.path))
  const { rows } = readLedger(commit)
  const previous = git('ls-tree', '--name-only', `${commit}^`, ledger) ? readLedger(`${commit}^`).rows : []
  const added = rows.filter(row => !previous.some(old => row.line === old.line && row.section === old.section))
  const removed = previous.filter(old => !rows.some(row => row.line === old.line && row.section === old.section))
  const ids = new Set(message.match(/\b\d{4}-[\w-]+\b/g))
  const fail = (reason: string) => { throw new Error(`${commit.slice(0, 10)} ${reason}`) }
  if (!upstream && touched[0]) fail(`expected dsh: for ${touched[0].path}`)
  if (upstream && changed.some(edit => product.test(edit.path) && edit.path !== ledger)) fail('mixed product and upstream edits')
  const isForgiven = commit === mergedWithoutLedger
  const hasLedger = changed.some(edit => edit.path === ledger)
  if (upstream && (!touched.length || !hasLedger && !isForgiven)) fail('upstream edits require a ledger update')
  for (const row of [...added, ...removed]) {
    if (!ids.has(row.id) || (!upstream && row.section !== '生成物')) fail(`unexpected ledger change ${row.id} ${row.path}`)
  }
  const recorded = isForgiven ? rows.filter(row => ids.has(row.id)) : [...added, ...removed]
  for (const edit of touched) {
    if (!recorded.some(row => matches(row, edit) || (row.section !== moved && row.path === edit.path))) fail(`missing ledger change for ${edit.path}`)
  }
  for (const edit of changed.filter(edit => generated.test(edit.path))) {
    if (!rows.some(row => matches(row, edit) && ids.has(row.id))) fail(`unattributed generated file ${edit.path}`)
  }
}

/**
 * The history checks that passed before, kept beside the repository's objects. A commit never changes, so a pass holds
 * until the rules do: the file is named by this script's own hash. Without it every run walks the whole history again.
 */
class PassedChecks {
  private readonly file: string
  private readonly passed: Set<string>

  constructor() {
    const rules = createHash('sha256').update(readFileSync(fileURLToPath(import.meta.url))).digest('hex').slice(0, 16)
    const folder = resolve(git('rev-parse', '--git-common-dir'), 'openatelier-ledger')
    mkdirSync(folder, { recursive: true })
    this.file = joinPath(folder, rules)
    this.passed = new Set(existsSync(this.file) ? readFileSync(this.file, 'utf8').split('\n') : [])
  }

  /**
   * Run a check on a commit unless it passed before. A failing check throws and is not kept.
   * @param kind - which check: one commit may be checked both as a merge and for its resolution.
   * @param commit - the commit's full hash.
   * @param check - the check.
   */
  once(kind: 'commit' | 'merge' | 'resolution', commit: string, check: (commit: string) => void): void {
    const key = `${kind} ${commit}`
    if (this.passed.has(key)) return
    check(commit)
    appendFileSync(this.file, `${key}\n`)
    this.passed.add(key)
  }
}

const upstreamMergeSubject = 'dsh: 合并 DeepSeek Harness '

function parentsOf(commit: string): string[] {
  return git('show', '-s', '--format=%P', commit).split(' ').filter(Boolean)
}

function isUpstreamMerge(commit: string): boolean {
  return git('show', '-s', '--format=%s', commit).startsWith(upstreamMergeSubject)
}

/** @returns Whether `ancestor` is reachable from `ref`. */
function contains(ref: string, ancestor: string): boolean {
  return git('merge-base', ancestor, ref) === git('rev-parse', ancestor)
}

/** @returns The upstream merges an OpenAtelier merge brings in, newest first. */
function upstreamMergesIn(merge: string): string[] {
  return git('log', '--merges', '--topo-order', '--format=%H', `--grep=^${upstreamMergeSubject}`, `${merge}^1..${merge}^2`).split('\n').filter(Boolean)
}

/**
 * The upstream integrated after an OpenAtelier merge: the newer of the two sides, which must lie on one line.
 * @param upstream - the upstream integrated on the first parent's side.
 * @param merge - the merge commit.
 * @returns the upstream commit the merged tree's ledger has to name.
 */
function upstreamAfterProductMerge(upstream: string, merge: string): string {
  const [newest] = upstreamMergesIn(merge)
  if (!newest) return upstream
  const incoming = git('rev-parse', `${newest}^2`)
  if (contains(upstream, incoming)) return upstream
  if (!contains(incoming, upstream)) throw new Error(`Diverged upstream in ${newest}`)
  return incoming
}

/**
 * An OpenAtelier merge may only resolve conflicts: every upstream path its combined diff touches must have a ledger
 * row at the merge, a generated one under 生成物, so a resolution cannot slip an unrecorded upstream edit in.
 * @param merge - the merge commit.
 */
function checkResolution(merge: string) {
  const resolved = git('diff-tree', '--cc', '--name-only', '--no-commit-id', '-r', merge).split('\n').filter(Boolean)
  const { rows } = readLedger(merge)
  for (const path of resolved) {
    if (product.test(path)) continue
    const isRecorded = rows.some(row => row.section !== moved && row.path === path && (row.section === '生成物') === generated.test(path))
    if (!isRecorded) throw new Error(`${merge.slice(0, 10)} merge resolution without ledger change for ${path}`)
  }
}

/**
 * An OpenAtelier merge (the merge-commit flow, not an upstream merge): each commit it brings in, those its first
 * parent lacks, is checked as a commit of its own, a merge among them for its resolution; then its own resolution.
 * An upstream merge among them is judged by the ledger of the merged tree, like one on the first parent, and the
 * upstream commits behind it are not OpenAtelier's.
 * @param merge - the merge commit.
 * @param join - the first integration, which every OpenAtelier line holds.
 * @param passed - the checks that need no second run.
 */
function checkProductMerge(merge: string, join: string, passed: PassedChecks) {
  if (!contains(`${merge}^2`, join)) throw new Error(`Unexpected merge ${merge}`)
  const upstreamMerges = upstreamMergesIn(merge)
  const brought = git('rev-list', '--reverse', '--topo-order', `${merge}^1..${merge}^2`, ...upstreamMerges.map(commit => `^${commit}^2`))
    .split('\n').filter(commit => commit && !upstreamMerges.includes(commit))
  for (const commit of brought) {
    const parents = parentsOf(commit)
    if (parents.length === 1) passed.once('commit', commit, checkCommit)
    else if (parents.length === 2) passed.once('resolution', commit, checkResolution)
    else throw new Error(`Unexpected merge ${commit}`)
  }
  checkResolution(merge)
}

/** Locate the merge preserving upstream file history.
 * @param ref Tip of the integration branch.
 * @returns The first integration commit.
 */
export function historyJoin(ref: string): string {
  const join = git('log', ref, '--first-parent', '--merges', '--format=%H', '-1', '--grep=^dsh: 接上 DeepSeek Harness 5cbf6b8d 的历史')
  if (!join) throw new Error('Missing initial upstream merge')
  return join
}

/** Check the selected tree and all product commits since the first integration.
 * @param ref Revision to verify.
 * @param cached Inspect the index including a pending upstream or OpenAtelier merge.
 */
export function checkLedger(ref = 'HEAD', cached = false): void {
  const join = historyJoin(ref)
  let upstream = git('rev-parse', `${join}^1`)
  const tree = cached ? git('write-tree') : git('rev-parse', `${ref}^{tree}`)
  const history = git('rev-list', '--first-parent', '--reverse', '--parents', `${join}..${ref}`).split('\n').filter(Boolean)
  const passed = new PassedChecks()
  for (const line of history) {
    const [commit = '', ...parents] = line.split(' ')
    if (parents.length === 1) passed.once('commit', commit, checkCommit)
    else if (parents.length !== 2 || !parents[1]) throw new Error(`Unexpected merge ${commit}`)
    else if (isUpstreamMerge(commit)) {
      git('merge-base', '--is-ancestor', upstream, parents[1])
      upstream = parents[1]
    } else {
      passed.once('merge', commit, merge => { checkProductMerge(merge, join, passed) })
      upstream = upstreamAfterProductMerge(upstream, commit)
    }
  }
  if (cached && existsSync(git('rev-parse', '--git-path', 'MERGE_HEAD'))) {
    const incoming = git('rev-parse', 'MERGE_HEAD')
    if (contains(incoming, join)) {
      const pending = git('commit-tree', tree, '-p', 'HEAD', '-p', incoming, '-m', 'pending merge')
      checkProductMerge(pending, join, passed)
      upstream = upstreamAfterProductMerge(upstream, pending)
    } else {
      git('merge-base', '--is-ancestor', upstream, incoming)
      upstream = incoming
    }
  }
  const { base, rows } = readLedger(tree)
  if (base !== upstream) throw new Error(`Expected upstream parent ${upstream}`)
  checkUniqueRows(rows)
  if (git('ls-tree', '--name-only', tree, '--', '.github', '.gitlab-ci.yml')) throw new Error('Upstream CI remains in the tree')
  checkCopies(tree, base, rows)
  const changes = edits(base, tree).filter(edit => !product.test(edit.path))
  for (const change of changes) {
    if (!rows.some(row => matches(row, change))) throw new Error(`Unlisted ${change.status} ${change.path}`)
  }
  for (const row of rows) {
    if (row.section !== moved && row.section !== '生成物' && !changes.some(edit => matches(row, edit))) throw new Error(`Stale ledger row ${row.path}`)
  }
}

if (import.meta.main) {
  checkLedger('HEAD', process.argv.includes('--cached'))
  console.log('DSH ledger checked')
}
