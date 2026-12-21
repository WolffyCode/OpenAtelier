/** One directory list kept current from its change stream. */
import type { Context } from '@deepseek-ai/cordis'
import { RemoteStreamCarrierError } from '@deepseek-ai/dsh-api-gateway/client'
import type { Change } from '@openatelier/agent-contracts/public'

/** A followed list and what tells its rows apart. */
export interface Followed<T, K> {
  readonly name: string
  open(signal: AbortSignal): AsyncIterable<Change<T, K>>
  keyOf(entry: T): string
  /** The key of a removal, in the same form as {@link keyOf}. */
  removedKey(key: K): string
  /** Called with the whole list after every change. */
  changed(entries: readonly T[]): void
}

/**
 * Follow a stream of the directory for as long as the returned disposer is not called. A Host without the directory
 * has no such stream, which then tells nothing.
 * @param ctx - scope with the directory's Remote namespaces mounted.
 * @param name - what the stream is called in the log.
 * @param open - opens it, again after every interruption.
 * @param take - called with each value.
 * @returns stops following and waits for the stream to close.
 */
export function watch<T>(
  ctx: Context, name: string, open: (signal: AbortSignal) => AsyncIterable<T>, take: (value: T) => void,
): () => Promise<void> {
  const stream = ctx.remote.$stream<T>({
    name, open,
    ended: accepted => accepted
      ? new RemoteStreamCarrierError(`${name} ended`)
      : /* plain-error: The stream reports it to the log. */ new Error(`${name} is not available`),
  })
  const read = async (): Promise<void> => {
    for await (const delivery of stream) {
      delivery.accept()
      take(delivery.value)
    }
  }
  const reading = read().catch((error: unknown) => {
    // The deployment decides whether the Host has a directory; without one the interface offers DSH alone.
    console.info(`[agent-sessions] ${name} is not followed`, error)
  })
  return async () => {
    await stream.dispose()
    await reading
  }
}

/**
 * Keep a list current from its change stream.
 * @param ctx - scope with the directory's Remote namespaces mounted.
 * @param followed - the list.
 * @returns stops following and waits for the stream to close.
 */
export function follow<T, K>(ctx: Context, followed: Followed<T, K>): () => Promise<void> {
  const entries = new Map<string, T>()
  return watch(ctx, followed.name, signal => followed.open(signal), (value) => {
    switch (value.kind) {
      case 'baseline':
        entries.clear()
        for (const entry of value.entries) entries.set(followed.keyOf(entry), entry)
        break
      case 'upsert':
        entries.set(followed.keyOf(value.entry), value.entry)
        break
      case 'remove':
        entries.delete(followed.removedKey(value.key))
    }
    followed.changed([...entries.values()])
  })
}
