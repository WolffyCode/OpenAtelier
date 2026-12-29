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

export type Capability = { id: string; kind: 'own' | 'watch' | 'feed' | 'duplex'; write?: true; target?: (value: never) => string }
export type CapabilityTable = Readonly<Record<string, Capability>>
