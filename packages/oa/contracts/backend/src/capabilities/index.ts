import type { DaemonClient } from '@getpaseo/client/internal/daemon-client'

export { capabilities } from '../methods.ts'

export interface Source<Value> {
  getSnapshot(): Value
  subscribe(changed: () => void, failed: (error: Error) => void): () => void
}

export type Open<Args, In, Out> = (args: Args, out: {
  send(value: Out): void
  end(error?: Error): void
  readonly buffered: number
}) => { receive(value: In): void; closed(): void }

export interface DirectCapability {
  id: string
  kind: 'pass' | 'watch' | 'store'
  method: keyof DaemonClient & string
  max: number
  options?: number
  /** Call this on the object that the method returns, instead of returning the object. */
  act?: string
  /** All that the list in the first argument may name. */
  only?: readonly string[]
}
export type Capability = DirectCapability | { id: string; kind: 'own' | 'feed' | 'duplex' | 'watch' }
export type CapabilityTable = Readonly<Record<string, Capability>>
