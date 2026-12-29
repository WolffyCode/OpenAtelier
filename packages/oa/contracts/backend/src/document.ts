import { z } from 'zod'

// Bound the encoded document including JSON escaping, before it enters an 8 MiB frame.
export function fitsLayout(text: string): boolean {
  const limit = 7 * 1024 * 1024
  return text.length <= limit && new TextEncoder().encode(JSON.stringify(text)).byteLength <= limit
}

export const layout = z.string().min(2).refine((value) => {
  if (!fitsLayout(value)) return false
  try {
    const document = JSON.parse(value)
    return typeof document === 'object' && document !== null && !Array.isArray(document)
  } catch {
    return false
  }
})
export const layoutWrite = z.strictObject({ revision: z.int().nonnegative(), layout })
