import { normalize } from 'node:path'

/** Compare without writing prompts, packet values or error messages into the test report. */
export function same(left, right, { roots, fields = () => undefined } = {}) {
  const spaces = new Map()
  const fail = path => { throw new Error('Mismatch at ' + path.join('.')) }
  function pair(kind, a, b, path) {
    if (!['id', 'time'].includes(kind) || typeof a !== typeof b ||
        !['number', 'string'].includes(typeof a) || a === '' || b === '') fail(path)
    if (!spaces.has(kind)) spaces.set(kind, [new Map(), new Map()])
    const [forward, reverse] = spaces.get(kind)
    if ((forward.has(a) && forward.get(a) !== b) || (reverse.has(b) && reverse.get(b) !== a)) fail(path)
    forward.set(a, b)
    reverse.set(b, a)
  }
  function visit(a, b, path) {
    if (typeof a !== typeof b) fail(path)
    if (a && typeof a === 'object') {
      if (!b || Array.isArray(a) !== Array.isArray(b) || (Array.isArray(a) && a.length !== b.length)) fail(path)
      for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
        const next = [...path, key]
        if (!Object.hasOwn(a, key) || !Object.hasOwn(b, key)) fail(next)
        visit(a[key], b[key], next)
      }
      return
    }
    if ((a === null || a === '') && a === b) return
    const kind = fields(path, a, b)
    if (kind instanceof RegExp) {
      // Only the single captured identifier may vary. A whole match can also include labels or model names.
      const pattern = new RegExp(kind.source, kind.hasIndices ? kind.flags : kind.flags + 'd')
      function capture(value) {
        pattern.lastIndex = 0
        const match = typeof value === 'string' && pattern.exec(value)
        if (!match || match.length !== 2 || !match.indices[1]) fail(path)
        const [start, end] = match.indices[1]
        return { id: match[1], before: value.slice(0, start), after: value.slice(end) }
      }
      const left = capture(a)
      const right = capture(b)
      if (left.before !== right.before || left.after !== right.after) fail(path)
      return pair('id', left.id, right.id, path)
    }
    if (kind) return pair(kind, a, b, path)
    if (roots && typeof a === 'string' && roots.some(root => a.includes(root) || b.includes(root))) {
      // Check ownership before equality: a leaked path is byte-for-byte identical on both sides.
      const separator = path.at(-1) === 'PATH' ? /([:\n])/u : /(\n)/u
      const paths = (value, root) => value.split(separator).map(line => {
        const prefix = line.startsWith('Path: ') ? 'Path: ' : ''
        const name = line.slice(prefix.length)
        const owner = roots.find(base => name === base || name.startsWith(base + '/'))
        if (!owner) return { line }
        // Keep the exact spelling for comparison. Reject traversal before removing the private prefix.
        const resolved = normalize(name)
        if (owner !== root || (resolved !== root && !resolved.startsWith(root + '/')) ||
            name.slice(root.length).split('/').includes('..')) fail(path)
        const tail = name.slice(root.length)
        if (path.at(-1) === 'cwd' && /^\/paseo-claude-model-discovery-[a-zA-Z0-9]{6}$/u.test(tail)) {
          return { prefix, tail: '/paseo-claude-model-discovery-', id: tail.slice(-6) }
        }
        const upload = tail.match(/^\/data\/paseo\/uploads\/(upload_[\da-f-]{36})(\/.*)$/u)
        return upload ? { prefix, id: upload[1], tail: upload[2] } : { prefix, tail }
      })
      const left = paths(a, roots[0])
      const right = paths(b, roots[1])
      if (left.length !== right.length) fail(path)
      for (const [i, entry] of left.entries()) {
        const other = right[i]
        if (entry.line !== other.line || entry.prefix !== other.prefix || entry.tail !== other.tail) fail(path)
        if (entry.id || other.id) pair('id', entry.id, other.id, path)
      }
      return
    }
    if (Object.is(a, b)) return
    fail(path)
  }
  visit(left, right, [])
}

export function compareCli(a, b) {
  for (const side of [a, b]) {
    if (!side.trace.some(row => row.type === 'input')) throw new Error('No CLI input')
  }
  // Paseo starts one-shot version checks concurrently with the stdio channel. Each has its own ordered log.
  function channels({ trace }) {
    const versions = []
    const protocol = []
    for (const row of trace) {
      const channel = row.type === 'launch' && row.args.includes('--version') ? versions : protocol
      channel.push(row)
    }
    return { versions, protocol }
  }
  same(channels(a), channels(b), { roots: [a.root, b.root], fields: (path, left) => {
    const field = path.slice(2).join('.')
    if (field === 'packet.params.config.mcp_servers.paseo.url') {
      return /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/_internal\/mcp\/agents$/u
    }
    if (field === 'packet.params.config.mcp_servers.paseo.http_headers.Authorization') {
      return /^Bearer ([a-zA-Z0-9_-]{43})$/u
    }
    if (/^args\.\d+$/u.test(field) && left.startsWith('shell_environment_policy.set.PASEO_AGENT_ID=')) {
      return /(?<=^shell_environment_policy\.set\.PASEO_AGENT_ID=")([a-f0-9-]{36})(?="$)/u
    }
    if (['pid', 'packet.request_id', 'packet.response.request_id', 'packet.response.response.toolUseID',
      'packet.uuid', 'packet.session_id', 'packet.request.message_uuid', 'packet.params.clientUserMessageId',
      'packet.params.threadId', 'packet.params.turnId', 'packet.params.expectedTurnId',
      'values.PASEO_AGENT_ID', 'values.PASEO_WORKSPACE_ID'].includes(field)) return 'id'
  } })
}

/** Keep Error's non-enumerable name, message and cause. Only stack frames are process-local diagnostics. */
export function failure(error) {
  if (!(error instanceof Error)) return error
  const fields = new Set(['name', 'message', ...Object.getOwnPropertyNames(error)])
  fields.delete('stack')
  return Object.fromEntries([...fields].map(key => [key, failure(error[key])]))
}
