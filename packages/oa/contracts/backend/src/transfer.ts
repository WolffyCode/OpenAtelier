/** How a window moves bytes: one HTTP request for each ticket. */
export const transfer = {
  path: '/files',
  ticketHeader: 'x-oa-ticket',
  /** Everything Paseo says about a file besides its bytes, as encoded JSON. */
  fileHeader: 'x-oa-file',
  /** The Paseo App refuses more before it uploads. */
  maxBytes: 50 * 1024 * 1024,
} as const
