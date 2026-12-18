/** Browser entry for the Web client. */
import '@deepseek-ai/dsh-client-ui-theme/brand-font.css'
import { AppWebEntry, applyIndexInjections } from '@deepseek-ai/dsh-client-web'
import { OpenAtelierBootScreen } from '@openatelier/shell/client/boot'

interface DesktopBootGlobal {
  dshDesktopBoot?: {
    failed(message: string): Promise<void>
    ready(): Promise<{ injections: Parameters<typeof applyIndexInjections>[0]; streamBaseUrl: string }>
    /** Restart the application with its Host, as the menu's 「重启应用与 Host」. */
    restart(): Promise<void>
  }
}
const desktop = (globalThis as DesktopBootGlobal).dshDesktopBoot
/** How long 「重试」 waits for the page's source to answer before it leaves the page as it is. */
const SOURCE_PROBE_MS = 3000

/**
 * Start the boot over (S16 二「重试」): reload the page once its source answers, so the backend is reached again and
 * every plugin loads anew. A browser's page comes from the backend, so with the backend down a reload would land on the
 * browser's own error page; the desktop serves the page itself and answers at once, its boot waiting for the backend.
 * @returns whether the page is reloading.
 */
async function reloadWhenReachable(): Promise<boolean> {
  try {
    const answer = await fetch(window.location.href, { cache: 'no-store', signal: AbortSignal.timeout(SOURCE_PROBE_MS) })
    if (!answer.ok) return false
  } catch (error) {
    // The source did not answer in time or at all: the screen keeps waiting and the connection retries meanwhile.
    console.warn('web app: the page source did not answer; not reloading', error)
    return false
  }
  window.location.reload()
  return true
}
const reportFailure = (reason: unknown): void => {
  if (desktop === undefined) throw reason
  void desktop.failed(reason instanceof Error ? reason.message : String(reason)).catch(console.error)
}

try {
  const el = document.getElementById('root')
  if (el === null) throw new Error('web app: missing #root')
  // Only the desktop shell can restart the backend; a browser's boot screen offers just 「重试」 (S16 二).
  const restart = desktop === undefined ? undefined : () => { void desktop.restart().catch(console.error) }
  const screen = new OpenAtelierBootScreen(el, {
    restart, storage: window.localStorage, session: window.sessionStorage, reloadWhenReachable,
  })
  const entry = new AppWebEntry(el, screen)
  if (desktop !== undefined) {
    const gate = (globalThis as { __DSH_BOOT_READY__?: PromiseWithResolvers<void> }).__DSH_BOOT_READY__
    if (gate === undefined) throw new Error('desktop web: boot readiness is missing')
    void desktop.ready().then(async ({ injections, streamBaseUrl }) => {
      const transport = globalThis as { __DSH_TRANSPORT__?: { ownsHost: boolean; streamBaseUrl: string } }
      transport.__DSH_TRANSPORT__ = { ownsHost: true, streamBaseUrl }
      await applyIndexInjections(injections, src => new Promise<void>((resolve, reject) => {
        const script = document.createElement('script')
        script.src = src
        script.onload = () => { resolve() }
        script.onerror = () => { reject(new Error(`desktop web: failed to load ${src}`)) }
        document.head.append(script)
      }))
      gate.resolve()
    }).catch((error: unknown) => { gate.reject(error) })
  }
  void entry.run(desktop === undefined ? undefined : reportFailure)
} catch (reason) {
  reportFailure(reason)
}
