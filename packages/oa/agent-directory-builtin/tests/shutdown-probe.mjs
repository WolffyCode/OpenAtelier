/** Test-only activity and trace kept inside the disposable Desktop profile. */
import { appendFileSync } from 'node:fs'
import { join } from 'node:path'

const behavior = 'fixture-behavior'
const trace = value => appendFileSync(join(process.env.OA_TEST_ROOT, 'events'), value + '\n')

export function apply(ctx) {
  ctx.effect(() => () => { trace('disposed') })
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact', path: '/install-activity',
    handler(_request, response) {
      if (behavior !== 'absent') {
        const remove = ctx.get('workspaceRegistry').activities.register({
          async inspect(signal) {
            if (behavior !== 'silent') return 'idle'
            return new Promise(resolve => signal.addEventListener('abort', () => {
              trace('inspection-aborted')
              resolve('unknown')
            }, { once: true }))
          },
          async freeze() { trace('freeze') },
          thaw() { trace('thaw') },
          async stop(reason, deadline, signal) {
            trace('stop-' + reason)
            trace('budget-' + Math.floor(deadline - performance.now()))
            if (behavior === 'timeout') {
              signal.addEventListener('abort', () => { trace('expired') }, { once: true })
              return new Promise(() => {})
            }
            if (behavior === 'pending') return { kind: 'pending', reason: 'unconfirmed' }
            trace('stopped')
            return { kind: 'stopped' }
          },
        }, 'isolated-test')
        ctx.effect(() => remove)
      }
      response.end('ready')
    },
  }))
}
