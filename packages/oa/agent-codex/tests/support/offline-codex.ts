/**
 * The real `codex` command shut off from everything but one port on 127.0.0.1. A `codex` script placed first on the
 * daemon's PATH runs the real command under `sandbox-exec` with outbound connections limited to that port and to
 * local sockets, so neither Codex nor the proxy settings of this machine can reach anything outside it.
 */
import { execFileSync } from 'node:child_process'
import { chmodSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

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
