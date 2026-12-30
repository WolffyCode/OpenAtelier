// Bound the encoded document including JSON escaping, before it enters an 8 MiB frame.
export function fitsLayout(value: object): boolean {
  const limit = 7 * 1024 * 1024
  return new TextEncoder().encode(JSON.stringify(value)).byteLength <= limit
}
