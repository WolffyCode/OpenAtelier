/** The official help lists every entry except the hidden worktree alias. */
type Owner = 'forward' | 'backend' | 'unsupported' | 'plugin' | 'local'

/** Every supported, local or explicitly rejected top-level command, including hidden aliases. */
export const owners: ReadonlyMap<string, Owner> = new Map<string, Owner>([
  ['ls', 'forward'],
  ['run', 'forward'],
  ['import', 'forward'],
  ['clone', 'forward'],
  ['attach', 'forward'],
  ['logs', 'forward'],
  ['stop', 'forward'],
  ['delete', 'forward'],
  ['send', 'forward'],
  ['inspect', 'forward'],
  ['wait', 'forward'],
  ['archive', 'forward'],
  ['agent', 'forward'],
  ['terminal', 'forward'],
  ['script', 'forward'],
  ['schedule', 'forward'],
  ['heartbeat', 'forward'],
  ['permit', 'forward'],
  ['provider', 'forward'],
  ['project', 'forward'],
  ['workspace', 'forward'],
  ['worktree', 'forward'],
  ['hooks', 'local'],
  ['help', 'local'],
  ['daemon', 'backend'],
  ['start', 'backend'],
  ['restart', 'backend'],
  ['status', 'backend'],
  ['reload', 'backend'],
  ['pair', 'backend'],
  ['onboard', 'backend'],
  ['plugin', 'unsupported'],
  ['hub', 'unsupported'],
  ['host', 'unsupported'],
  ['speech', 'unsupported'],
  ['usage', 'unsupported'],
])

const globalFlags = new Set(['--json', '--no-color', '--no-headers', '--quiet', '-q'])
const valueFlags = new Set([
  '--prompt', '--prompt-file', '--image', '--timeout', '--behavior', '--title', '--name', '--provider', '--model',
  '--worktree', '--workspace', '--new-workspace', '--cwd', '--mode', '--thinking', '--label', '--env', '--wait-timeout',
])
const managed = new Set(['start', 'stop', 'pair', 'onboard', 'set-password', 'run'])
const groups = new Set(['agent', 'daemon', 'project', 'schedule', 'workspace', 'terminal', 'heartbeat', 'script', 'permit', 'provider', 'worktree'])
const helpFlags = new Set(['--help', '-h'])

/** A command's owner, output selection and operands needed for backend actions and error reporting. */
export interface Invocation {
  readonly kind: Owner | 'help' | 'selector' | 'managed'
  readonly json: boolean
  readonly command: string
  readonly config?: { readonly args: readonly string[]; readonly literal: boolean }
  readonly target?: string
  readonly help?: string[]
}

/** Decide ownership before loading a command. Values of options and message bodies never select a command.
 * @param argv Unmodified arguments after oa.
 * @returns Local decision and the destination for any uncertain delivery notice.
 */
export function classify(argv: readonly string[]): Invocation {
  const words: string[] = []
  let json = false
  let help = argv.length === 0
  const selector = argv.some(arg => /^--(?:host|home)(?:=|$)/u.test(arg))
  let unknownOption = false
  let version = false
  let literal = false
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? ''
    if (arg === '--') {
      words.push(...argv.slice(i + 1))
      break
    }
    if (arg === '--json') json = true
    if (globalFlags.has(arg)) continue
    if (arg === '--format' || arg === '-o') {
      json ||= argv[i + 1]?.toLowerCase() === 'json'
      i++
      continue
    }
    if (/^(?:--format=|-o.)/u.test(arg)) {
      json ||= /^(?:--format=|-o)json$/iu.test(arg)
      continue
    }
    if (helpFlags.has(arg)) {
      help = true
      continue
    }
    if (arg === '-v' || arg === '--version') {
      if (!words.length) version = true
      continue
    }
    if (arg === '--string' && words[0] === 'daemon' && words[1] === 'config') {
      literal = true
      continue
    }
    if (words[0] === 'daemon' && words[1] === 'config' && /^-\d/u.test(arg)) {
      words.push(arg)
      continue
    }
    if (arg.startsWith('-')) {
      if (!words.length || (words.length === 1 && words[0] === 'agent') || owners.get(words[0] ?? '') === 'backend') unknownOption = true
      if (valueFlags.has(arg)) i++
      continue
    }
    words.push(arg)
  }
  if (words[0] === 'help') {
    help = true
    words.shift()
  } else if (words[1] === 'help' && groups.has(words[0] ?? '')) {
    help = true
    words.splice(1, 1)
  }
  const [root = '', sub = ''] = words
  const command = root === 'agent' || root === 'daemon' ? sub : root
  const info = { json, command }
  if (selector) return { ...info, kind: 'selector' }
  if (unknownOption) return { ...info, kind: 'unsupported' }
  if (version && !root) return { ...info, kind: 'local' }
  const owner = owners.get(root)
  if (owner === 'unsupported' || (root && !owner)) return { ...info, kind: 'unsupported' }
  if (help) {
    // Rebuild a help-only invocation. Never pass a delimiter or option that could consume the help flag.
    const path = words.filter(word => /^[a-z][a-z0-9-]*$/u.test(word))
    return { ...info, kind: 'help', help: [...path, '--help'] }
  }
  if (!owner) return { ...info, kind: 'unsupported' }
  if (owner === 'backend' && managed.has(command)) return { ...info, kind: 'managed' }
  if (root === 'daemon' && sub && !['status', 'reload', 'config', 'restart'].includes(sub)) {
    return { ...info, kind: 'unsupported' }
  }
  if (root === 'daemon' && sub === 'config') {
    return { ...info, kind: 'backend', config: { args: words.slice(2), literal } }
  }
  if (owner === 'backend' && words.length > (root === 'daemon' ? 2 : 1)) return { ...info, kind: 'unsupported' }
  if (root === 'agent' && sub === 'open') return { ...info, kind: 'backend' }
  const target = words[root === 'agent' ? 2 : 1]
  if ((command === 'send' || command === 'wait') && target) return { ...info, kind: owner, target }
  return { ...info, kind: owner }
}
