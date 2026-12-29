import { z } from 'zod'

export { z }
export const id = z.string().min(1).max(256).regex(/^[^\s\p{Cc}]+$/u)
export const agent = z.uuid()
