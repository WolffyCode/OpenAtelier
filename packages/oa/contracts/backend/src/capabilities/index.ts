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
}
export type Capability = DirectCapability | { id: string; kind: 'own' | 'feed' | 'duplex' }
export type CapabilityTable = Readonly<Record<string, Capability>>
