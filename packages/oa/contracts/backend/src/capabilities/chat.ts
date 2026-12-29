import { methods } from '../methods.ts'

function target(input: string | [string] | { agentId: string }) {
  if (typeof input === 'string') return input
  return Array.isArray(input) ? input[0] : input.agentId
}

export const chat = {
  [methods.bootstrap]: { kind: 'own' },
  [methods.history]: { kind: 'own' },
  [methods.create]: { kind: 'own', target, write: true },
  [methods.get]: { kind: 'own', target },
  [methods.send]: { kind: 'own', target, write: true },
  [methods.cancel]: { kind: 'own', target, write: true },
  [methods.fetch]: { kind: 'own', target },
  [methods.watch]: { kind: 'watch', target },
  [methods.respond]: { kind: 'own', target, write: true },
} as const
