/** Check a candidate lock against the DSH baseline and the reviewed Paseo graph, reporting every difference. */
import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { load } from 'js-yaml'
import z from 'zod'
import { git } from './check-dsh-ledger.ts'

const lockPath = 'pnpm-lock.yaml'

/**
 * Paseo's release moved after the reviewed commit, and the Claude SDK it brings with it. Everything else it depends on must
 * still be exactly what was reviewed; only these packages take the new version, with these published contents.
 */
const paseoMove = {
  from: '0.21.4',
  to: '0.22.4',
  integrity: {
    client: 'sha512-C/+t2hpz3SI0+ASEIHw/nn5PpVWPrWTJMAwkh9zyRw76A4wMn03OKB86qOA+YAOcfGADnoWR7q5ggkiQmkzOTg==',
    highlight: 'sha512-IhmcYPNx3Dp8ggIlSP89fCPeI1SMnFaRcLg5h7R9ZwG3rY8+Hs1UJ+DW4tqt7dmVpZWz2teQcm64JlrEnzxkfw==',
    plugin: 'sha512-tMboCCmWhtKOWM0Q++d91FmeiRW88BdXII/kvUFkUBCW5qGwzJx8KhrIoSwgVpw9Oz+gBO/Nu5mPGtHL5u1xgA==',
    protocol: 'sha512-3anZ2aJHrOfuh7DZXPXF9wUgngKOz2Cjx5ZRKbTavZrfLiDoIDSg2dm62G1tKZxkJlttQC/Ryw70y27iD7w0NA==',
    relay: 'sha512-4b4+RLlEolulQrsxqMRS+MaecAjZNbB09Ip1B8OeNYBv3PTLUF5rSjgICmFEIRASr2J7mWXwr2hoHdKNSqxCFw==',
    server: 'sha512-oT6kUY54ew40OmcKVrcBVgINSN1PXlUY0ig9nwwmlRpQLULbOQy3oykXT1/lEBYZ3Jw6t7fLT3pjARHJk0fvTA==',
  },
}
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

function commitOf(ref: string): string {
  return git('rev-parse', '--verify', '--end-of-options', ref + '^{commit}')
}

function baseline(commit: string): Lock {
  return lockSchema.parse(load(git('show', commit + ':' + lockPath)))
}

const sdkMove = {
  name: '@anthropic-ai/claude-agent-sdk',
  from: '0.3.326',
  to: '0.3.354',
  integrity: 'sha512-9lk05vJUrtQyb0O/iGxMuKXc6gOdb0oeqO1VJ5KlahWN9gez7NziMxHI4ktzptQLwPZ2GknYTCNRd4CC4BWeKg==',
}

/** @param line A line of the reviewed lock.
 * @returns It with the versions that moved.
 */
function moved(line: string): string {
  const withPaseo = line.includes('@getpaseo/') ? line.replaceAll(paseoMove.from, paseoMove.to) : line
  return withPaseo.includes(sdkMove.name) ? withPaseo.replaceAll(sdkMove.from, sdkMove.to) : withPaseo
}

/** @returns The reviewed lock with the packages that moved at the releases that replaced the reviewed ones. */
function reviewedLock(commit: string): Lock {
  const { from, to, integrity } = paseoMove
  const text = git('show', commit + ':' + lockPath).split('\n').map(moved).join('\n')
  const lock = lockSchema.parse(load(text))
  const sdk = `${sdkMove.name}@${sdkMove.to}`
  lock.packages[sdk] = { ...lock.packages[sdk], resolution: { integrity: sdkMove.integrity } }
  for (const [name, hash] of Object.entries(integrity)) {
    const key = `@getpaseo/${name}@${to}`
    lock.packages[key] = { ...lock.packages[key], resolution: { integrity: hash } }
    for (const importer of Object.values(lock.importers)) {
      const link = z.object({ version: z.string() }).optional().parse(importer['dependencies']?.[`@getpaseo/${name}`])
      if (link) importer['dependencies'] = { ...importer['dependencies'], [`@getpaseo/${name}`]: { ...link, version: link.version.replaceAll(from, to) } }
    }
  }
  return lock
}

type Problems = string[]

function expectEqual(problems: Problems, actual: unknown, expected: unknown, message: string): void {
  if (!isDeepStrictEqual(actual, expected)) problems.push(message)
}

const componentPackages = [
  'canvas', 'chat-content-embedded', 'component-browser', 'component-chat-tree', 'component-editor', 'component-files',
  'component-terminal',
]
/** Packages whose component tests load vite-tsconfig-paths. */
const typescriptPeers = new Set(componentPackages.map(name => 'packages/oa/' + name))
const contracts = 'packages/oa/agent-contracts'
type Importer = Lock['importers'][string]

/**
 * These packages used vite-tsconfig-paths without declaring typescript, so pnpm filled the peer from whatever the lock
 * held, and Paseo brings typescript 5.9.3. They now declare the root's typescript; nothing else may change.
 */
function checkTypescriptPeer(problems: Problems, path: string, actual: Importer, original: Importer, root: Importer | undefined): void {
  expectEqual(problems, actual['devDependencies']?.['typescript'], root?.['devDependencies']?.['typescript'],
    path + ' typescript differs from the root')
  const devDependencies = Object.fromEntries(Object.entries(actual['devDependencies'] ?? {}).filter(([name]) => name !== 'typescript'))
  expectEqual(problems, { ...actual, devDependencies }, original, 'Importer drift in ' + path)
}

const desktopHost = 'apps/desktop-host'
/** The 0311 Host plugins and what they need at run time may ship with the Desktop Host, only as workspace links. */
const hostPackages = ['agent-claude', 'agent-codex', 'agent-contracts', 'agent-directory', 'agent-directory-paseo', 'identity', 'paseo-runtime']

function checkDesktopHost(problems: Problems, actual: Importer, original: Importer): void {
  const dependencies = { ...actual['dependencies'] }
  for (const name of hostPackages) {
    const key = '@openatelier/' + name
    if (dependencies[key] === undefined) continue
    expectEqual(problems, dependencies[key], { specifier: 'workspace:*', version: 'link:../../packages/oa/' + name },
      'Desktop Host dependency ' + key + ' is not the workspace package')
    delete dependencies[key]
  }
  expectEqual(problems, { ...actual, dependencies }, original, 'Importer drift in ' + desktopHost)
}

const localHost = 'packages/oa/hosts'

/** The local Host's identity names its host to the 0311 plugins, so it takes their types and moves `dsh-brand` to run time. */
function checkLocalHost(problems: Problems, actual: Importer, original: Importer): void {
  const brand = '@deepseek-ai/dsh-brand'
  const { [brand]: movedBrand, ...developed } = original['devDependencies'] ?? {}
  const added = Object.fromEntries(['agent-contracts', 'agent-directory'].map(name => [
    '@openatelier/' + name, { specifier: 'workspace:~', version: 'link:../' + name },
  ]))
  const expected = {
    ...original,
    dependencies: { ...original['dependencies'], [brand]: movedBrand },
    devDependencies: { ...developed, ...added },
  }
  expectEqual(problems, actual, expected, 'Importer drift in ' + localHost)
}

function checkImporters(problems: Problems, base: Lock, candidate: Lock): void {
  for (const [path, original] of Object.entries(base.importers)) {
    const actual = candidate.importers[path]
    if (!actual) {
      problems.push('Missing importer ' + path)
      continue
    }
    if (typescriptPeers.has(path)) {
      checkTypescriptPeer(problems, path, actual, original, candidate.importers['.'])
      continue
    }
    if (path === desktopHost) {
      checkDesktopHost(problems, actual, original)
      continue
    }
    if (path === localHost) {
      checkLocalHost(problems, actual, original)
      continue
    }
    if (path !== contracts) {
      expectEqual(problems, actual, original, 'Importer drift in ' + path)
      continue
    }
    // This existing package acquired new Host dependencies. Preserve every old binding.
    for (const [group, entries] of Object.entries(original)) {
      for (const [name, entry] of Object.entries(entries)) {
        expectEqual(problems, actual[group]?.[name], entry, 'Changed contract dependency ' + name)
      }
    }
  }
}

// Overrides can update peer declarations. Only accept metadata already reviewed
// for the same package, with the old integrity and actual edges unchanged.
function checkRecords(problems: Problems, base: Lock, candidate: Lock, reviewed: Lock, group: 'packages' | 'snapshots'): string[] {
  const changes: string[] = []
  const metadata = group === 'packages' ? ['peerDependencies', 'peerDependenciesMeta'] : ['transitivePeerDependencies']
  for (const [key, original] of Object.entries(base[group])) {
    const actual = candidate[group][key]
    if (!actual) {
      problems.push('Missing ' + group + ' entry ' + key)
      continue
    }
    if (isDeepStrictEqual(actual, original)) continue
    const previous = reviewed[group][key]
    if (!previous) {
      problems.push('Unreviewed change in ' + key)
      continue
    }
    const expected = { ...original }
    for (const field of metadata) {
      if (Object.hasOwn(previous, field)) expected[field] = previous[field]
      else delete expected[field]
    }
    expectEqual(problems, actual, expected, group + ' drift in ' + key)
    changes.push(key)
  }
  return changes
}

/** Entries the baseline lacks, such as this line's own dependencies, must be exactly the reviewed ones. */
function checkAdditions(problems: Problems, base: Lock, candidate: Lock, reviewed: Lock): number {
  let additions = 0
  for (const group of ['packages', 'snapshots'] as const) {
    for (const [key, actual] of Object.entries(candidate[group])) {
      if (Object.hasOwn(base[group], key)) continue
      additions++
      const previous = reviewed[group][key]
      if (!previous) problems.push('Unreviewed new ' + group + ' entry ' + key)
      else expectEqual(problems, actual, previous, 'New ' + group + ' entry drift in ' + key)
    }
  }
  return additions
}

function paseoGraph(problems: Problems, lock: Lock): Set<string> {
  const graph = new Set<string>()
  function visit(key: string): void {
    if (graph.has(key)) return
    const snapshot = lock.snapshots[key]
    if (!snapshot) {
      problems.push('Missing Paseo snapshot ' + key)
      return
    }
    graph.add(key)
    for (const edges of [snapshot.dependencies, snapshot.optionalDependencies]) {
      for (const [name, ref] of Object.entries(edges ?? {})) visit(Object.hasOwn(lock.snapshots, ref) ? ref : name + '@' + ref)
    }
  }
  const runtime = lock.importers['packages/oa/paseo-runtime']?.['dependencies']
  if (!runtime) {
    problems.push('Missing Paseo runtime importer')
    return graph
  }
  for (const name of ['@getpaseo/client', '@getpaseo/server']) {
    const { version } = z.object({ version: z.string() }).parse(runtime[name])
    visit(name + '@' + version)
  }
  return graph
}

function checkPaseo(problems: Problems, reviewed: Lock, candidate: Lock): number {
  const graph = paseoGraph(problems, candidate)
  expectEqual(problems, graph, paseoGraph(problems, reviewed), 'Paseo dependency closure changed')
  for (const key of graph) {
    const name = key.split('(', 1)[0]
    if (!name || !candidate.packages[name]) {
      problems.push('Missing Paseo package ' + key)
      continue
    }
    expectEqual(problems, candidate.packages[name], reviewed.packages[name], 'Paseo package drift in ' + name)
    expectEqual(problems, candidate.snapshots[key], reviewed.snapshots[key], 'Paseo snapshot drift in ' + key)
  }
  return graph.size
}

/**
 * @param alphaRef The integrated alpha-2.0 commit whose resolutions must survive.
 * @param reviewedRef A reviewed commit from before that integration, whose own additions are the accepted ones.
 * @param lockText The candidate lock, the working tree's by default.
 * @returns What was compared, with every difference found rather than the first.
 * @throws Error when the reference contains the integration or is the checked commit itself.
 */
export function checkResolutions(alphaRef: string, reviewedRef: string, lockText = readFileSync(lockPath, 'utf8')) {
  const alpha = commitOf(alphaRef)
  const reference = commitOf(reviewedRef)
  if (reference === commitOf('HEAD')) throw new Error('The reviewed reference is the checked commit itself')
  if (git('merge-base', alpha, reference) === alpha) throw new Error('The reviewed reference already contains ' + alpha)
  const base = baseline(alpha)
  const reviewed = reviewedLock(reference)
  const candidate = lockSchema.parse(load(lockText))
  const problems: Problems = []
  checkImporters(problems, base, candidate)
  return {
    alphaRef: alpha, reviewedRef: reference, importers: Object.keys(base.importers).length,
    packages: Object.keys(base.packages).length, snapshots: Object.keys(base.snapshots).length,
    peerMetadata: checkRecords(problems, base, candidate, reviewed, 'packages'),
    transitivePeerMetadata: checkRecords(problems, base, candidate, reviewed, 'snapshots'),
    additions: checkAdditions(problems, base, candidate, reviewed),
    paseoSnapshots: checkPaseo(problems, reviewed, candidate),
    problems,
  }
}

if (import.meta.main) {
  const [alphaRef, reviewedRef] = process.argv.slice(2)
  if (!alphaRef || !reviewedRef) throw new Error('Usage: node check-dsh-resolutions.ts <integrated-alpha-ref> <reviewed-ref-before-it>')
  const result = checkResolutions(alphaRef, reviewedRef)
  console.log(JSON.stringify(result, null, 1))
  if (result.problems.length > 0) process.exitCode = 1
}
