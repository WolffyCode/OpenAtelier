import { fileURLToPath } from 'node:url'
import { openDataRoot } from '@openatelier/backend-core-configuration/root'
import { launchGuard } from '@openatelier/backend-core-guard'
import { version } from './version.ts'

/**
 * Start the application, or find the one already running, and show its page. Nothing depends on the caller afterwards.
 * @param file Absolute path to the local user's deployment settings.
 * @param show Receives a single-use address that signs the browser in.
 */
export async function openApplication(file: string, show: (address: string) => void) {
  const entry = new URL(`./backend.${import.meta.url.endsWith('.ts') ? 'ts' : 'js'}`, import.meta.url)
  const opened = await launchGuard({
    root: openDataRoot(), version, versions: {},
    backend: { program: fileURLToPath(entry), args: [file], env: process.env as Record<string, string>, input: null },
  })
  if (opened.state !== 'cancelled') show(opened.reply as string)
  return opened
}
