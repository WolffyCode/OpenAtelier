/**
 * Takes named fields out of one JSON line and passes over everything else, so that what was said in a conversation is
 * neither decoded nor kept when only its numbers are wanted.
 */
import type { Fields } from '@openatelier/agent-directory/parsing'

/** The fields wanted of an object: `true` for a text, number or flag, or what is wanted of an object inside. */
export interface Wanted { readonly [name: string]: true | Wanted }

const quote = 0x22
const backslash = 0x5c
const openObject = 0x7b
const closeObject = 0x7d
const openList = 0x5b
const closeList = 0x5d
const comma = 0x2c
const colon = 0x3a

/** Thrown inside only: the line is no JSON object. */
class Malformed extends /* plain-error: Never leaves pickedFields. */ Error {}

function isBlank(byte: number | undefined): boolean {
  return byte === 0x20 || byte === 0x09 || byte === 0x0a || byte === 0x0d
}

class Line {
  private at = 0

  constructor(private readonly bytes: Buffer) {}

  object(wanted: Wanted): Fields {
    this.expect(openObject)
    const found: Record<string, unknown> = {}
    if (this.next() === closeObject) {
      this.at++
      return found
    }
    for (;;) {
      const name = this.text()
      this.expect(colon)
      const want = Object.hasOwn(wanted, name) ? wanted[name] : undefined
      const starts = this.next()
      if (want === undefined) this.pass()
      else if (want === true) {
        const isPlain = starts !== openObject && starts !== openList
        const value = this.pass()
        if (isPlain) found[name] = JSON.parse(value.toString())
      } else if (starts === openObject) found[name] = this.object(want)
      else this.pass()
      if (this.next() === closeObject) {
        this.at++
        return found
      }
      this.expect(comma)
    }
  }

  end(): void {
    if (this.next() !== undefined) throw new Malformed()
  }

  /** @returns The first byte that is no blank, which stays the next one. */
  private next(): number | undefined {
    while (isBlank(this.bytes[this.at])) this.at++
    return this.bytes[this.at]
  }

  private expect(byte: number): void {
    if (this.next() !== byte) throw new Malformed()
    this.at++
  }

  private text(): string {
    if (this.next() !== quote) throw new Malformed()
    const start = this.at
    this.passText()
    return String(JSON.parse(this.bytes.toString('utf8', start, this.at)))
  }

  private passText(): void {
    for (;;) {
      const end = this.bytes.indexOf(quote, this.at + 1)
      if (end < 0) throw new Malformed()
      this.at = end
      let escapes = 0
      while (this.bytes[end - 1 - escapes] === backslash) escapes++
      if (escapes % 2 === 0) break
    }
    this.at++
  }

  /** @returns The bytes of the value passed over. */
  private pass(): Buffer {
    this.next()
    const start = this.at
    let depth = 0
    do {
      const byte = this.bytes[this.at]
      if (byte === undefined) throw new Malformed()
      if (byte === quote) {
        this.passText()
        continue
      }
      const isEnd = byte === comma || byte === closeObject || byte === closeList
      // A number or a word has no end of its own: what follows belongs to the object around it.
      if (depth === 0 && isEnd) break
      if (byte === openObject || byte === openList) depth++
      if (byte === closeObject || byte === closeList) depth--
      this.at++
    } while (depth > 0 || !this.isAtEnd(start))
    if (this.at === start) throw new Malformed()
    return this.bytes.subarray(start, this.at)
  }

  private isAtEnd(start: number): boolean {
    const first = this.bytes[start]
    const isClosed = first === quote || first === openObject || first === openList
    const byte = this.bytes[this.at]
    return isClosed || byte === comma || byte === closeObject || byte === closeList
  }
}

/** Reads wanted fields without decoding the rest.
 * @param line One line of a log.
 * @param wanted The fields to take.
 * @returns Those of them that are there, or undefined when the line is no JSON object.
 */
export function pickedFields(line: Buffer, wanted: Wanted): Fields | undefined {
  try {
    const reader = new Line(line)
    const fields = reader.object(wanted)
    reader.end()
    return fields
  } catch (error) {
    // JSON.parse refuses a word that is none, such as a cut number.
    if (error instanceof Malformed || error instanceof SyntaxError) return undefined
    throw error
  }
}
