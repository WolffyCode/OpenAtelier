import { methods } from '../methods.ts'

export const chat = {
  [methods.bootstrap]: { kind: 'own' },
  [methods.history]: { kind: 'own' },
  [methods.create]: { kind: 'own' },
  [methods.get]: { kind: 'own' },
  [methods.send]: { kind: 'own' },
  [methods.cancel]: { kind: 'own' },
  [methods.fetch]: { kind: 'own' },
  [methods.watch]: { kind: 'watch' },
  [methods.respond]: { kind: 'own' },
} as const
