/** The backend's only way in from a window. It stays as it is whatever the interface table says. */
import type { Context } from '@deepseek-ai/cordis'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { createBackendError, failureOf, isCallName, isWatchName } from '@openatelier/backend-contract'
import type { HostId, PluginId, WireAnswer, WireArgument, WireItem } from '@openatelier/backend-contract/types'
import type { OaBackend } from './service.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    oaBackendWire: BackendWire
  }
}

function unknownCall(name: string): Error {
  return createBackendError({ message: `The backend has no call ${name}` })
}

/** Paseo's answers came as JSON and go on as JSON; writing them drops what is undefined. */
function asJson(value: unknown): JsonValue {
  return value as JsonValue
}

/** Failures travel as answers: an error of the way between keeps its code and message only, and Paseo's have more. */
export class BackendWire extends TypertRemoteService {
  /**
   * @param ctx - the backend's own context.
   * @param backend - what carries the calls out.
   */
  constructor(ctx: Context, private readonly backend: OaBackend) {
    super(ctx, 'oaBackendWire')
  }

  /**
   * Carry out a call that answers once.
   * @param hostId - which computer.
   * @param name - the call, such as `chat.send`.
   * @param args - its arguments.
   * @param skippedHooks - plugins the caller goes without.
   * @param signal - the caller left. What was sent is not taken back.
   * @returns the answer, or why there is none.
   */
  @Remote
  async call(
    hostId: HostId, name: string, args: readonly WireArgument[], skippedHooks: readonly PluginId[], signal: AbortSignal,
  ): Promise<WireAnswer> {
    try {
      if (!isCallName(name) || isWatchName(name)) throw unknownCall(name)
      const value = await this.backend.request(hostId, name, args.map(argument => argument.value), skippedHooks, signal)
      return value === undefined ? { ok: true } : { ok: true, value: asJson(value) }
    } catch (error) {
      return { ok: false, failure: failureOf(error) }
    }
  }

  /**
   * Carry out a call that answers with a stream.
   * @param hostId - which computer.
   * @param name - the call, such as `timeline.watch`.
   * @param args - its arguments.
   * @param signal - the reader left.
   * @returns each item; a failure is the last one.
   */
  @Remote({ mode: 'stream' })
  async *watch(hostId: HostId, name: string, args: readonly WireArgument[], signal: AbortSignal): AsyncIterable<WireItem> {
    try {
      if (!isCallName(name) || !isWatchName(name)) throw unknownCall(name)
      const items = this.backend.open(hostId, name, args.map(argument => argument.value), signal)
      for await (const { kind, value } of items) yield { kind, value: asJson(value) }
    } catch (error) {
      if (!signal.aborted) yield { kind: 'failed', failure: failureOf(error) }
    }
  }
}
