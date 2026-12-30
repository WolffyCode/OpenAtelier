import { terminalApis, type TerminalDirectories } from '@openatelier/contracts-backend'
import type { Builtin } from '@openatelier/frontend-plugin-kernel'
import { terminalCoreManifest, terminalPoints, terminalTile } from '../../manifest.ts'
import { Terminals } from '../model/index.ts'

/** The entry and its models have the lifetime of the window. */
export const terminalCore: Builtin = {
  public: true,
  manifest: terminalCoreManifest,
  activate(context) {
    context.model(terminalPoints.model, ({ api, events }) => new Terminals(api, events))
    context.tile(terminalTile, {
      color: 'graphite',
      choices: {
        title: '最近使用的目录', placeholder: '搜目录',
        subscribe(update) {
          let stream: ReturnType<typeof context.api.subscribe> | undefined
          let stopped = false
          async function follow() {
            try {
              stream = context.api.subscribe(terminalApis.directories.id)
              for await (const snapshot of stream) {
                if (stopped) return
                const { home, paths } = snapshot as TerminalDirectories
                update(paths.map((value) => {
                  const display = value === home || value.startsWith(home + '/') ? '~' + value.slice(home.length) : value
                  const start = display.lastIndexOf('/')
                  const group = start < 0 ? '' : display.slice(0, start) || '/'
                  return { value, label: display.slice(start + 1) || '/', group, icon: 'lucide/folder' }
                }))
              }
            } catch {
              // The tile still opens the home directory while the feed is unavailable.
              if (!stopped) update([])
            }
          }
          void follow()
          return () => { stopped = true; void stream?.release() }
        },
      },
    })
    context.action(terminalPoints.open, ({ open, input }) => open({
      kind: 'oa:terminal', ...(typeof input === 'string' && input.startsWith('/') && { state: { cwd: input } }),
    }))
  },
}
