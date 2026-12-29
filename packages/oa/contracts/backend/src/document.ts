import { z } from 'zod'

// Bound the encoded document including JSON escaping, before it enters an 8 MiB frame.
export const layout = z.string().min(2).max(7 * 1024 * 1024).refine((value) => {
  if (new TextEncoder().encode(JSON.stringify(value)).byteLength > 7 * 1024 * 1024) return false
  try {
    const document = JSON.parse(value)
    return typeof document === 'object' && document !== null && !Array.isArray(document)
  } catch {
    return false
  }
})
export const layoutWrite = z.strictObject({ revision: z.int().nonnegative(), layout })
