/**
 * Optional packages the source workspace removes under one exact parent release, such as the native CLI packages of
 * the Claude Agent SDK that Paseo brings in. The desktop runtime is installed by its own workspace, so it removes the
 * same ones; version rewrites such as the undici pins stay in the source workspace only.
 */
const removal = /^ {2}'((?:@[^/'\s]+\/)?[^@'\s]+@\d+\.\d+\.\d+[^>'\s]*)>((?:@[^/'\s]+\/)?[^@'\s]+)': '-'$/gmu

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
}

/**
 * @param workspaceYaml The source workspace's pnpm-workspace.yaml.
 * @returns Every `parent@version>child: '-'` override, ready for the runtime workspace.
 */
export function runtimeRemovals(workspaceYaml: string): Record<string, string> {
  return Object.fromEntries([...workspaceYaml.matchAll(removal)].map(([, parent, child]) => [`${parent}>${child}`, '-']))
}

/**
 * @param lockfile The runtime workspace's lockfile.
 * @param removals What {@link runtimeRemovals} returned.
 * @throws Error naming the first removed package the lockfile still resolves at its parent's version.
 */
export function verifyRuntimeRemovals(lockfile: string, removals: Readonly<Record<string, string>>): void {
  for (const key of Object.keys(removals)) {
    const separator = key.indexOf('>')
    const parent = key.slice(0, separator)
    const child = key.slice(separator + 1)
    const version = parent.slice(parent.lastIndexOf('@') + 1)
    const resolved = new RegExp(`^ {2}['"]?${escapeRegExp(child)}@${escapeRegExp(version)}(?:\\([^\\r\\n]*\\))?['"]?:`, 'mu')
    if (resolved.test(lockfile)) throw new Error(`desktop runtime: lockfile still resolves ${child}@${version} removed under ${parent}`)
  }
}
