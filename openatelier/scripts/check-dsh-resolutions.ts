/** Check a candidate lock against the DSH baseline and the reviewed Paseo graph. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { load } from 'js-yaml'
import z from 'zod'
import { git } from './check-dsh-ledger.ts'

const lockPath = 'pnpm-lock.yaml'
const links = z.record(z.string(), z.string())
const records = z.record(z.string(), z.unknown())
const lockSchema = z.object({
  importers: z.record(z.string(), z.record(z.string(), records)),
  packages: z.record(z.string(), records),
  snapshots: z.record(z.string(), z.looseObject({
    dependencies: links.optional(),
    optionalDependencies: links.optional(),
  })),
})
type Lock = z.infer<typeof lockSchema>

function baseline(ref: string): Lock {
  const commit = git('rev-parse', '--verify', '--end-of-options', ref + '^{commit}')
  return lockSchema.parse(load(git('show', commit + ':' + lockPath)))
}

const canvas = 'packages/oa/canvas'

/**
 * 0310's canvas used vite-tsconfig-paths without declaring typescript, so pnpm filled the peer from whatever the lock
 * held, and Paseo brings typescript 5.9.3. Canvas now declares the root's typescript; nothing else may change.
 * @param actual Canvas in the candidate lock.
 * @param root The workspace root in the candidate lock.
 * @returns Canvas without that one declaration.
 */
function canvasBeforeTypescript(actual: Lock['importers'][string], root: Lock['importers'][string] | undefined) {
  const added = actual['devDependencies']?.['typescript']
  assert.deepEqual(added, root?.['devDependencies']?.['typescript'], 'Canvas typescript differs from the root')
  const devDependencies = Object.fromEntries(Object.entries(actual['devDependencies'] ?? {}).filter(([name]) => name !== 'typescript'))
  return { ...actual, devDependencies }
}

function checkImporters(base: Lock, candidate: Lock): void {
  for (const [path, original] of Object.entries(base.importers)) {
    const actual = candidate.importers[path]
    assert(actual, 'Missing importer ' + path)
    if (path === canvas) {
      assert.deepEqual(canvasBeforeTypescript(actual, candidate.importers['.']), original, 'Importer drift in ' + path)
      continue
    }
    if (path !== 'packages/oa/agent-contracts') {
      assert.deepEqual(actual, original, 'Importer drift in ' + path)
      continue
    }
    // This existing package acquired new Host dependencies. Preserve every old binding.
    for (const [group, entries] of Object.entries(original)) {
      for (const [name, entry] of Object.entries(entries)) {
        assert.deepEqual(actual[group]?.[name], entry, 'Changed contract dependency ' + name)
      }
    }
  }
}

// Overrides can update peer declarations. Only accept metadata already reviewed
// for the same package, with the old integrity and actual edges unchanged.
function checkRecords(base: Lock, candidate: Lock, reviewed: Lock, group: 'packages' | 'snapshots'): string[] {
  const changes: string[] = []
  const metadata = group === 'packages' ? ['peerDependencies', 'peerDependenciesMeta'] : ['transitivePeerDependencies']
  for (const [key, original] of Object.entries(base[group])) {
    const actual = candidate[group][key]
    assert(actual, 'Missing ' + group + ' entry ' + key)
    if (isDeepStrictEqual(actual, original)) continue
    const expected = { ...original }
    const previous = reviewed[group][key]
    assert(previous, 'Unreviewed change in ' + key)
    for (const field of metadata) {
      if (Object.hasOwn(previous, field)) expected[field] = previous[field]
      else delete expected[field]
    }
    assert.deepEqual(actual, expected, group + ' drift in ' + key)
    changes.push(key)
  }
  return changes
}

function paseoGraph(lock: Lock): Set<string> {
  const graph = new Set<string>()
  function visit(key: string): void {
    if (graph.has(key)) return
    const snapshot = lock.snapshots[key]
    assert(snapshot, 'Missing Paseo snapshot ' + key)
    graph.add(key)
    for (const edges of [snapshot.dependencies, snapshot.optionalDependencies]) {
      for (const [name, ref] of Object.entries(edges ?? {})) visit(Object.hasOwn(lock.snapshots, ref) ? ref : name + '@' + ref)
    }
  }
  const runtime = lock.importers['packages/oa/paseo-runtime']?.dependencies
  assert(runtime, 'Missing Paseo runtime importer')
  for (const name of ['@getpaseo/client', '@getpaseo/server']) {
    const { version } = z.object({ version: z.string() }).parse(runtime[name])
    visit(name + '@' + version)
  }
  return graph
}

function checkPaseo(reviewed: Lock, candidate: Lock): number {
  const graph = paseoGraph(candidate)
  assert.deepEqual(graph, paseoGraph(reviewed), 'Paseo dependency closure changed')
  for (const key of graph) {
    const name = key.split('(', 1)[0]
    assert(name && candidate.packages[name], 'Missing Paseo package ' + key)
    assert.deepEqual(candidate.packages[name], reviewed.packages[name], 'Paseo package drift in ' + name)
    assert.deepEqual(candidate.snapshots[key], reviewed.snapshots[key], 'Paseo snapshot drift in ' + key)
  }
  return graph.size
}

const [alphaRef, reviewedRef] = process.argv.slice(2)
if (!alphaRef || !reviewedRef) throw new Error('Usage: node check-dsh-resolutions.ts <alpha-ref> <reviewed-paseo-ref>')
const base = baseline(alphaRef)
const reviewed = baseline(reviewedRef)
const candidate = lockSchema.parse(load(readFileSync(lockPath, 'utf8')))
checkImporters(base, candidate)
console.log(JSON.stringify({
  alphaRef, reviewedRef, importers: Object.keys(base.importers).length,
  packages: Object.keys(base.packages).length, snapshots: Object.keys(base.snapshots).length,
  peerMetadata: checkRecords(base, candidate, reviewed, 'packages'),
  transitivePeerMetadata: checkRecords(base, candidate, reviewed, 'snapshots'),
  paseoSnapshots: checkPaseo(reviewed, candidate),
}))
