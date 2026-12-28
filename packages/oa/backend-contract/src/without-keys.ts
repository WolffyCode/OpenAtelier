/** Hide credentials in settings and diagnostics shared by the Host and the interface. */
/** What stands for a value nobody may read off the screen. */
export const masked = '••••'

/** A value a shell takes as it is. One with a command, a variable or a path in it stays visible, since it says what runs. */
const plainValue = String.raw`(?![./~])[\w+=.:@%-][\w+/=.:@%-]*`
const secretName = String.raw`[\w-]*(?:api[ _-]?key|access[ _-]?key|token|secret|password|passwd|credential|signature)(?:[_-][\w-]*)?`
/** A quote, also one of a JSON text inside another. */
const quote = String.raw`\\*["']?`
/** What a name or a word says is a key: `--token=x`, `API_KEY=x`, `X-Api-Key: x`, `Incorrect API key provided: x`, `Bearer x`. In
 * a sentence the next word may be an ordinary one.
 */
const named: readonly RegExp[] = [
  new RegExp(String.raw`((?:\b${secretName}|令牌|密钥|密码)(?: provided)?${quote}\s*[=:：]\s*${quote})(${plainValue})`, 'giu'),
  new RegExp(String.raw`(\b(?:bearer|basic)\s+)(${plainValue})`, 'giu'),
]
/** What is a key wherever it stands. */
const certain: readonly RegExp[] = [
  // `--token x`. Without the dashes the next word may be a command of its own.
  new RegExp(String.raw`(\s--?${secretName}\s+["']?)${plainValue}`, 'giu'),
  new RegExp(String.raw`([?&](?:key|auth|sig)=)${plainValue}`, 'giu'),
  // Keys known by how they start, and a JSON Web Token.
  /()\b(?:sk|pk|rk|ghp|gho|ghs|github_pat|glpat|xox[abps]|AKIA|AIza)[-_]?[\w-]{12,}/gu,
  /()\beyJ[\w-]{8,}\.[\w-]{8,}(?:\.[\w-]+)?/gu,
]
const shortestWithDigit = 6
const shortestWithoutDigit = 20
/** Words joined into one, such as `authentication_required`. */
const joinedWords = /^[a-z]+(?:[_-][a-z]+)+$/iu

/** @param value What stands after a name such as `token:` in a sentence.
 * @returns Whether it looks like a key rather than like a word or a status.
 */
function isKeyLike(value: string): boolean {
  if (/\d/u.test(value)) {
    return value.length >= shortestWithDigit
  }
  return value.length >= shortestWithoutDigit && !joinedWords.test(value)
}

/** Terminal colors can split a credential or separate it from the name that identifies it. */
const terminalStyle = new RegExp(String.raw`(?:\u001B\[|\u009B)[0-?]*[ -/]*m`, 'gu')

function hideKeys(text: string, isKey: (value: string) => boolean): string {
  const plain = text.replace(terminalStyle, '')
  const withoutCertain = certain.reduce((current, pattern) => current.replace(pattern, `$1${masked}`), plain)
  const withoutNamed = named.reduce((current, pattern) => current.replace(pattern, (whole, name: string, value: string) => (
    isKey(value) ? `${name}${masked}` : whole
  )), withoutCertain)
  return withoutNamed.replace(/(\/\/)[^\s/@]+@/gu, `$1${masked}@`)
}

/** Hides what looks like a password or key in a text shown to the user.
 * @param text A command or an address from a directory's settings.
 * @returns It with what looks like a password or a key hidden. What it runs or reaches stays readable.
 */
export function withoutKeys(text: string): string {
  return hideKeys(text, () => true)
}

/** Hides keys in a sentence, such as why a request was refused.
 * @param text What a service or an agent says.
 * @returns It with its keys hidden. Words that only follow one like `token:` stay, since they say what is wrong.
 */
export function proseWithoutKeys(text: string): string {
  return hideKeys(text, isKeyLike)
}
