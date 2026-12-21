/**
 * The real `codex` command shut off from everything but one port on 127.0.0.1. A `codex` script placed first on the
 * daemon's PATH runs the real command under `sandbox-exec` with outbound connections limited to that port and to
 * local sockets, so neither Codex nor the proxy settings of this machine can reach anything outside it.
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const sandboxCommand = '/usr/bin/sandbox-exec'

/** @returns The real command, from OA_CODEX_COMMAND or the PATH, or undefined when there is none. */
export function realCodex(): string | undefined {
  const configured = process.env.OA_CODEX_COMMAND
  if (configured) return configured
  try {
    return execFileSync('/usr/bin/which', ['codex'], { encoding: 'utf8' }).trim() || undefined
  } catch {
    // `which` exits non-zero when there is no such command, which only means the run is skipped.
    return undefined
  }
}

/** @param directory Where the script and its sandbox profile go; it is put first on the daemon's PATH.
 * @param codex The real command.
 * @param port The only port Codex may connect to.
 */
export function writeOfflineCodex(directory: string, codex: string, port: number): void {
  const profile = join(directory, 'offline.sb')
  writeFileSync(profile, [
    '(version 1)', '(allow default)', '(deny network-outbound)', '(allow network-outbound (remote unix-socket))',
    `(allow network-outbound (remote ip "localhost:${port}"))`, '',
  ].join('\n'))
  const script = join(directory, 'codex')
  writeFileSync(script, `#!/bin/sh\nexec ${sandboxCommand} -f '${profile}' '${codex}' "$@"\n`)
  chmodSync(script, 0o755)
}

/** @param port The fake endpoint's port.
 * @param keyName The variable that holds its key.
 * @returns Codex's own configuration for the run: the fake endpoint as its model provider, and questions in the default
 * mode, which 0.177.4 keeps behind a feature.
 */
export function offlineConfig(port: number, keyName: string): string {
  return [
    'model_provider = "fake"', '[model_providers.fake]', 'name = "Fake"', `base_url = "http://127.0.0.1:${port}/v1"`,
    `env_key = "${keyName}"`, 'wire_api = "responses"', '[features]', 'default_mode_request_user_input = true', '',
  ].join('\n')
}

const stopMs = 20_000
const pollMs = 200

/** @param pid A process.
 * @returns It and every process below it.
 */
function family(pid: number): number[] {
  const processes = execFileSync('/bin/ps', ['-axo', 'pid=,ppid='], { encoding: 'utf8' }).trim().split('\n')
    .map(line => line.trim().split(/\s+/u).map(Number) as [pid: number, parent: number])
  const found = [pid]
  for (const parent of found) found.push(...processes.filter(row => row[1] === parent).map(row => row[0]))
  return found
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    // No such process.
    return false
  }
}

/**
 * The real `codex` command, shut off as above, for a whole window: the daemon's PATH, a Codex home whose model is the
 * fake endpoint, and the deployment patch that gives the Codex provider that home.
 * @param sandbox The window's isolated home and environment.
 * @param codex The real command.
 * @param port The fake endpoint's port.
 * @param key Its key.
 * @returns The patch, and how to stop the daemon once the Host has stopped.
 */
export function useOfflineCodex(sandbox: { home: string; env: NodeJS.ProcessEnv }, codex: string, port: number, key: string) {
  const { home, env } = sandbox
  const bin = join(home, 'codex-bin')
  const codexHome = join(home, 'codex-home')
  mkdirSync(bin, { mode: 0o700 })
  mkdirSync(codexHome, { mode: 0o700 })
  writeOfflineCodex(bin, codex, port)
  const keyName = 'OA_FAKE_CODEX_KEY'
  writeFileSync(join(codexHome, 'config.toml'), offlineConfig(port, keyName))
  env.PATH = `${bin}:${env.PATH ?? ''}`
  const local = '127.0.0.1,localhost'
  const settings = { env: { CODEX_HOME: codexHome, [keyName]: key, NO_PROXY: local, no_proxy: local } }
  const patch = join(home, 'codex.patch.yml')
  writeFileSync(patch, `- id: oa-paseo-runtime
  config:
    providers:
      codex: ${JSON.stringify(settings)}
- id: oa-agent-codex
  config:
    configDirectory: ${JSON.stringify(codexHome)}
`, { mode: 0o600 })
  const lock = () => join(env.OA_DATA_ROOT ?? '', 'paseo', 'paseo.pid')
  /** Call it once the Host has stopped. */
  const stopDaemon = async () => {
    if (!existsSync(lock())) return
    const { pid } = JSON.parse(readFileSync(lock(), 'utf8')) as { pid: number }
    if (!isRunning(pid)) return
    const processes = family(pid)
    process.kill(pid, 'SIGTERM')
    const deadline = performance.now() + stopMs
    while (processes.some(isRunning) && performance.now() < deadline) await delay(pollMs)
    assert.deepEqual(processes.filter(isRunning), [], 'the daemon or a command it started is still running')
  }
  return { patch, stopDaemon }
}
