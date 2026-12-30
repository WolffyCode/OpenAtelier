import { lifecycleApis, type ApplicationUpdate } from '@openatelier/contracts-backend'
import { toast } from '@openatelier/frontend-ui-base'
import { isClient } from './commands.ts'
import type { Business } from '@openatelier/frontend-plugin-kernel'

/** Resolves once every edit made here is stored, and rejects if that is impossible. */
type Unsaved = { save(): Promise<void> }
type Page = { plugins: Pick<Business, 'subscribe' | 'invoke'>; ended: AbortSignal }

/** A new socket gets its own subscription. Reauthorizing an existing one does not create a second page. */
export function followReplacement(failed: (error: unknown, canvas?: string) => void, canvasName: () => string | undefined) {
  let current: AbortSignal | undefined
  let notice: { message: string; dismiss(): void } | undefined
  return async ({ plugins, ended }: Page, apis: readonly { id: string }[], records: Unsaved) => {
    // An unknown stream would close the entire connection to an older backend.
    if (current === ended || !apis.some(item => item.id === lifecycleApis.update.id)) return
    current = ended
    let request: ApplicationUpdate = null

    async function reply(update: NonNullable<ApplicationUpdate>) {
      const name = canvasName()
      let saved = true
      try { await records.save() } catch (error) {
        if (ended.aborted || request !== update) return
        saved = false
        failed(error, name)
      }
      if (ended.aborted || request !== update) return
      await plugins.invoke(lifecycleApis.saved.id, { page: update.page, saved })
    }

    function report(error: unknown) {
      if (!ended.aborted) failed(error)
    }

    try {
      for await (const value of plugins.subscribe(lifecycleApis.update.id, { client: isClient() })) {
        request = value as ApplicationUpdate
        // Keep reading: another page can end the request before this write completes.
        if (current !== ended || ended.aborted) return
        if (request?.state === 'deferred') {
          if (notice?.message === request.message) continue
          notice?.dismiss()
          notice = { message: request.message, dismiss: toast(request.message, undefined, 0) }
        } else if (request) void reply(request).catch(report)
        else {
          notice?.dismiss()
          notice = undefined
        }
      }
    } catch (error) { report(error) } finally { request = null }
  }
}
