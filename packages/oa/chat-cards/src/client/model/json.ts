/** Reads JSON that may still be growing: what is complete is there, what is not yet is left out. */

const CLOSERS: Readonly<Record<string, string>> = { '{': '}', '[': ']' }

/** Everything up to the last finished value, with what is open closed. */
function finishedPart(text: string): string | undefined {
  const open: string[] = []
  let end = 0
  let previous = ''
  let isInString = false
  // Where a string began that may turn out to be a key; a key alone finishes nothing.
  let isKey = false
  const keep = (position: number): void => { end = position }
  for (let at = 0; at < text.length; at++) {
    const character = text.charAt(at)
    if (isInString) {
      if (character === '\\') at++
      else if (character === '"') {
        isInString = false
        previous = character
        if (!isKey) keep(at + 1)
      }
      continue
    }
    if (character === '"') {
      isInString = true
      isKey = open.at(-1) === '{' && (previous === '{' || previous === ',')
    } else if (character === '{' || character === '[') {
      open.push(character)
      keep(at + 1)
    } else if (character === '}' || character === ']') {
      open.pop()
      keep(at + 1)
    } else if (character === ',' && /[\w.]/u.test(previous)) {
      // A number, true, false or null ends only where something follows it.
      keep(at)
    }
    if (!/\s/u.test(character)) previous = character
  }
  return end === 0 ? undefined : text.slice(0, end) + open.reverse().map(bracket => CLOSERS[bracket]).join('')
}

/**
 * Read a JSON text.
 * @param text - the text.
 * @param isGrowing - whether more is coming; what is unfinished is then left out.
 * @returns the value; undefined when it is not JSON.
 */
export function readJson(text: string, isGrowing: boolean): unknown {
  if (text.length > 65536) return undefined
  const source = isGrowing ? finishedPart(text) : text
  if (source === undefined) return undefined
  try {
    return JSON.parse(source)
  } catch (_notJson) {
    // Shown as the code it is.
    return undefined
  }
}
