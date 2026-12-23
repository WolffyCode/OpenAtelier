/** Reads JSON that may still be growing: what is complete is there, what is not yet is left out. */

const CLOSERS: Readonly<Record<string, string>> = { '{': '}', '[': ']' }

/** Everything up to the last finished value, with what is open closed. */
function finishedPart(text: string): string | undefined {
  const open: string[] = []
  let finished: string | undefined
  let isInString = false
  // Where a string began that may turn out to be a key; a key alone finishes nothing.
  let stringStart = -1
  const keep = (end: number): void => {
    finished = text.slice(0, end) + open.toReversed().map(bracket => CLOSERS[bracket] ?? '').join('')
  }
  for (let at = 0; at < text.length; at++) {
    const character = text.charAt(at)
    if (isInString) {
      if (character === '\\') at++
      else if (character === '"') {
        isInString = false
        const isKey = open.at(-1) === '{' && /[{,]\s*$/u.test(text.slice(0, stringStart))
        if (!isKey) keep(at + 1)
      }
      continue
    }
    if (character === '"') {
      isInString = true
      stringStart = at
    } else if (character === '{' || character === '[') {
      open.push(character)
      keep(at + 1)
    } else if (character === '}' || character === ']') {
      open.pop()
      keep(at + 1)
    } else if (character === ',' && /[\w.]\s*$/u.test(text.slice(0, at))) {
      // A number, true, false or null ends only where something follows it.
      keep(at)
    }
  }
  return finished
}

/**
 * Read a JSON text.
 * @param text - the text.
 * @param isGrowing - whether more is coming; what is unfinished is then left out.
 * @returns the value; undefined when it is not JSON.
 */
export function readJson(text: string, isGrowing: boolean): unknown {
  const source = isGrowing ? finishedPart(text) : text
  if (source === undefined) return undefined
  try {
    return JSON.parse(source)
  } catch (_notJson) {
    // Shown as the code it is.
    return undefined
  }
}
