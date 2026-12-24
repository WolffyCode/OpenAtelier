/**
 * OpenAtelier's signature over a list or a package: Ed25519 over the bytes of the file as they are, kept in a file of
 * its own beside it.
 * @module
 */
import { createHash, createPublicKey, verify } from 'node:crypto'
import { z } from 'zod'

const SIGNATURE_FORMAT = 1
/** An Ed25519 key is 32 bytes and a signature 64. */
const KEY_BYTES = 32
const SIGNATURE_BYTES = 64

const signatureFile = z.object({ format: z.literal(SIGNATURE_FORMAT), signature: z.base64() })

/**
 * Read a key as the deployment gives it.
 * @param key - the 32 bytes of an Ed25519 public key in base64.
 * @returns whether it is one.
 */
export function isPublicKey(key: string): boolean {
  return Buffer.from(key, 'base64').length === KEY_BYTES
}

/**
 * Check a file against its signature.
 * @param content - the bytes that were signed.
 * @param signature - the content of the signature file.
 * @param keys - the public keys trusted, each 32 bytes in base64; with none, nothing passes.
 * @returns whether one of the keys signed exactly these bytes.
 */
export function isSignedBy(content: Uint8Array, signature: string, keys: readonly string[]): boolean {
  let parsed: unknown
  try {
    parsed = JSON.parse(signature)
  } catch (_error) {
    // Not a signature file.
    return false
  }
  const read = signatureFile.safeParse(parsed)
  if (!read.success) return false
  const bytes = Buffer.from(read.data.signature, 'base64')
  if (bytes.length !== SIGNATURE_BYTES) return false
  return keys.some((key) => {
    const x = Buffer.from(key, 'base64').toString('base64url')
    return verify(null, content, createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x }, format: 'jwk' }), bytes)
  })
}

/**
 * The checksum lists name packages by.
 * @param content - a file's bytes.
 * @returns their SHA-256 in lower-case hex.
 */
export function sha256(content: Uint8Array): string {
  return createHash('sha256').update(content).digest('hex')
}
