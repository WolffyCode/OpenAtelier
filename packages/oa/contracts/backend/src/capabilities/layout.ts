import { methods } from '../methods.ts'

export const layout = {
  [methods.loadLayout]: { kind: 'own' },
  [methods.saveLayout]: { kind: 'own', write: true },
} as const
