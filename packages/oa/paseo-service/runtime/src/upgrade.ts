import { setTimeout as delay } from 'node:timers/promises'
import { PaseoRuntimeError, type PaseoConnection, type PaseoRuntimeOptions } from './api.ts'
import { matchesLaunch, plan, release, type Launch } from './installation.ts'
import { wait, type Service } from './service.ts'

type Client = PaseoConnection['client']
type Agent = Awaited<ReturnType<Client['fetchAgents']>>['entries'][number]['agent']
const retryMs = 5000

/** The monitor has its own client. No diagnostic or failed inventory belongs to a window's request. */
export async function upgrade(
  options: PaseoRuntimeOptions, service: Service, signal: AbortSignal,
  inspect: () => Promise<Client>, busy: (agent: Agent) => boolean,
  replace: (launch: Launch, idle: () => Promise<boolean>) => Promise<boolean>,
  recover: () => Promise<unknown>,
) {
  const matches = (launch: Launch) => matchesLaunch(service.directory, service.launchDigest, launch)
  const read = async (fresh: boolean) => plan(await wait(options.launch(fresh), signal), options.build)
  async function review(client: Client) {
    let changed = Promise.withResolvers<void>()
    let revision = 0
    const wake = () => { revision++; changed.resolve() }
    let lost = false
    function disconnect() { lost = true; wake() }
    const offStatus = client.subscribeConnectionStatus((state) => { if (state.status !== 'connected') disconnect() })
    // Even a daemon missing a client feature can answer a plain inventory. Never infer idle from a failed probe.
    const hello = client.getLastServerInfoMessage()
    const consistent = hello?.version === service.version
    const features = hello?.features
    const scope = { includeBackground: !!features?.backgroundWorkspaces, filter: { includeInternal: true, excludeSubagents: false } }
    const stream = features?.ownedSubscriptions ? client.observeAgents(scope) : undefined
    const off = stream?.subscribe({ snapshot: wake, update: wake, error: disconnect })
    // A previous backend's calls aren't counted in this process. The directory still says idle
    // while the provider accepts a turn. waitForFinish also covers dispatch and pending starts.
    async function settled({ id }: Agent) {
      const { status, final } = await client.waitForFinish(id, options.timeoutMs ?? 30_000)
      if (!final || final.id !== id || status === 'timeout' || (status === 'error' && final.status !== 'error')) {
        throw new PaseoRuntimeError('oa:runtime.connection')
      }
      return status !== 'permission' && !busy(final)
    }
    async function idle() {
      let cursor: string | undefined
      do {
        const page = { limit: 200, ...cursor && { cursor } }
        const deadline = AbortSignal.any([signal, AbortSignal.timeout(options.timeoutMs ?? 30_000)])
        const { entries, pageInfo } = await wait(client.fetchAgents({ ...scope, page, signal: deadline }), deadline)
        if (entries.some(({ agent }) => busy(agent))) return false
        // Bound concurrent reads and reopen admission as soon as a state change invalidates this check.
        for (let i = 0; i < entries.length; i += 8) {
          const checks = entries.slice(i, i + 8).map(({ agent }) => settled(agent))
          const results = await wait(Promise.race([Promise.all(checks), changed.promise]), deadline)
          if (!results?.every(Boolean)) return false
        }
        if (!pageInfo.hasMore) return !lost && client.isConnected
        if (!pageInfo.nextCursor || cursor === pageInfo.nextCursor) throw new PaseoRuntimeError('oa:runtime.connection')
        cursor = pageInfo.nextCursor
      } while (!signal.aborted)
      return false
    }
    try {
      if (stream) await wait(stream.ready, signal)
      while (!lost && !signal.aborted) {
        changed = Promise.withResolvers<void>()
        const current = revision
        if (await idle() && current === revision) {
          const launch = await read(true)
          if (consistent && matches(launch)) { options.deferred?.(); return }
          if (current !== revision) continue
          if (await replace(launch, async () => await idle() && current === revision)) return
        }
        if (stream) await wait(changed.promise, signal)
        else await delay(retryMs, undefined, { signal, ref: false })
      }
      throw new PaseoRuntimeError('oa:runtime.connection')
    } finally {
      offStatus()
      off?.()
      void stream?.release().catch(() => {})
    }
  }

  let missing = false
  while (!signal.aborted) {
    try {
      if (missing) {
        await recover()
        return
      }
      const launch = await read(false)
      signal.throwIfAborted()
      // A different recorded server version needs a handshake to rule out a corrupted service record.
      if (service.version === release && matches(launch)) { options.deferred?.(); return }
      const client = await inspect()
      try { await review(client) } finally { await client.close() }
      return
    } catch (error) {
      if (signal.aborted) return
      const current = await wait(options.host.get(), signal).catch(() => undefined)
      if (signal.aborted) return
      missing = current === null
      if (missing) options.deferred?.('对话服务没起来，' + startupReason(error))
      else if (current?.pid === service.pid && current.started === service.started) {
        const config = error instanceof PaseoRuntimeError && error.code === 'oa:runtime.configuration'
        if (error instanceof PaseoRuntimeError && error.code === 'oa:runtime.installation') options.deferred?.(error.message)
        else options.deferred?.(config
          ? '提供方配置读不出来，先用原来的对话服务，改好后会自动换上。'
          : '暂时无法核对对话服务。')
      }
      await delay(retryMs, undefined, { signal, ref: false }).catch(() => {})
    }
  }
}

// Only messages produced at the private runtime boundary are safe to show in the window.
export function startupReason(error: unknown) {
  if (error instanceof PaseoRuntimeError) {
    if (error.code === 'oa:runtime.installation') return error.message
    if (error.code === 'oa:runtime.configuration' && error.message !== error.code) return error.message
    if (error.code === 'oa:runtime.timeout') return '启动超时。'
    if (error.code === 'oa:runtime.identity') return '服务身份核对失败。'
    if (error.code === 'oa:runtime.version') return '安装的版本不匹配。'
    if (error.code === 'oa:runtime.occupied') return '数据目录正被占用。'
    if (error.code === 'oa:runtime.configuration') return '请检查提供方配置。'
  }
  return '服务进程没有正常启动。'
}
