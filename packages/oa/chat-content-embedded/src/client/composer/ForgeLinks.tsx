/** Resolve a link against the current repository, only while that link is still in this draft. */
import { useEffect, useRef } from 'react'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ComposerHost } from './host.ts'

const links = /https:\/\/[\w.-]+(?::\d+)?\/[\w.-]+\/[\w.-]+\/(?:issues|pull)\/[1-9]\d*(?=$|[\s/?#.,;:!，。！、）)\]>'"`])/giu

/**
 * Search once per link until it leaves the draft, including when its attachment has been removed.
 * @param props The current input, Session and repository.
 * @returns No additional UI.
 */
export function ForgeLinks({ useInput, sessionId, forge, cwd }: Pick<PropsRuntime<'oa.chat.embedded.panel'>, 'useInput' | 'sessionId'> & {
  readonly forge: ComposerHost['forge']
  readonly cwd: string | undefined
}) {
  const urls = useInput(input => [...new Set(input.draft.match(links)?.map(url => url.toLowerCase()))].join('\n'))
  const seen = useRef(new Set<string>())
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    const present = new Set(urls.split('\n').filter(Boolean))
    for (const url of seen.current) if (!present.has(url)) seen.current.delete(url)
    const pending = [...present].filter(url => !seen.current.has(url))
    if (!pending.length) return
    const resolve = async () => {
      for (const url of pending) {
        const number = url.slice(url.lastIndexOf('/') + 1)
        const result = await forge.search(sessionId, number, signal).catch(() => undefined)
        if (signal.aborted) return
        const item = result?.items.find(candidate => candidate.url.toLowerCase() === url && String(candidate.number) === number
          && (candidate.type === 'forge_issue') === url.includes('/issues/'))
        if (item && forge.attach(sessionId, item)) seen.current.add(url)
      }
    }
    const timer = setTimeout(() => { void resolve() }, 300)
    return () => { clearTimeout(timer); controller.abort() }
  }, [sessionId, urls, cwd, forge])
  return null
}
