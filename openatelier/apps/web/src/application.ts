import { fileURLToPath } from 'node:url'
import { openDataRoot } from '@openatelier/backend-core-configuration/root'
import { launchGuard } from '@openatelier/backend-core-guard'
import { installed, version } from './version.ts'

/**
 * Start the application, or find the one already running, and show its page. Nothing depends on the caller afterwards.
 * @param file Absolute path to the local user's deployment settings.
 * @param show Receives a single-use address that signs the browser in.
 * @param allowUnresponsive Accept a backend timeout for this launch only.
 */
export async function openApplication(file: string, show: (address: string) => void, allowUnresponsive = false) {
  const entry = new URL(`./backend.${import.meta.url.endsWith('.ts') ? 'ts' : 'js'}`, import.meta.url)
  const root = openDataRoot()
  const opened = await launchGuard({
    root, version, allowUnresponsive, ...installed && { installed },
    backend: { program: fileURLToPath(entry), args: [file, version], env: process.env as Record<string, string>, input: null },
  })
  show(opened.reply as string)
  return { ...opened, root }
}
