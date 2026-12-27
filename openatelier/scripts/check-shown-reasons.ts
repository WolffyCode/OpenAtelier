/** Keep backend diagnostics out of the chat interface until shownReason has hidden their credentials. */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import ts from 'typescript'

const root = resolve(import.meta.dirname, '../..')
const client = 'packages/oa/chat-agent-sessions/src/client'
const cutovers = [
  { cut: 1, until: 'paseo-runtime/package.json', file: 'send/prompts.ts', statements: [
    'this.parts.moves.fail(session, to, result.error.message)',
  ] },
  { cut: 3, until: 'agent-directory-paseo/src/queue.ts', file: 'history/ForkAction.tsx', statements: [
    "setFailure(error instanceof Error ? error.message : t('fork.failed'))",
  ] },
  { cut: 4, until: 'chat-content-embedded/src/client/directory-change.ts', file: 'directory/start-draft.ts', statements: [
    'const { code, userMessage, pluginId } = error',
    'const message = userMessage ?? error.message',
    "return { kind: 'rejected', message: error.userMessage ?? error.message, mayExist: false }",
  ] },
]

function errorObject(node: ts.Node): boolean {
  const name = ts.isPropertyAccessExpression(node) ? node.name : node
  if (!ts.isIdentifier(name)) return false
  if (/^(?:err|error|failure|cause)$|Error$|Failure$/u.test(name.text)) return true
  const handler = ts.findAncestor(node, ts.isCatchClause)
  return handler?.variableDeclaration?.name.getText() === name.text
}

function rawMessage(node: ts.Node): boolean {
  if (ts.isIdentifier(node) && node.text === 'userMessage') {
    if (ts.isPropertyAssignment(node.parent) && node.parent.name === node) return false
    return !ts.isPropertySignature(node.parent)
  }
  if (ts.isBindingElement(node)) {
    const binding = node.parent.parent
    return (node.propertyName ?? node.name).getText() === 'message' && ts.isVariableDeclaration(binding)
      && !!binding.initializer && errorObject(binding.initializer)
  }
  if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)) {
    if (node.argumentExpression.text === 'userMessage') return true
    return node.argumentExpression.text === 'message' && errorObject(node.expression)
  }
  return ts.isPropertyAccessExpression(node) && node.name.text === 'message' && errorObject(node.expression)
}

/** @param file Relative path under the chat client.
 * @param text TypeScript or JSX source.
 * @param pending Cuts whose old route is still in service.
 * @returns Each unmasked statement once, with the file, location and replacement.
 */
export function exposedReasons(file: string, text: string, pending: ReadonlySet<number>): string[] {
  if (file === 'errors.ts' || !/message|userMessage/u.test(text)) return []
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const legacy = cutovers.find(entry => entry.file === file)
  const allowed = new Set(legacy?.statements)
  const statements = new Set<ts.Node>()
  const issues: string[] = []
  function visit(node: ts.Node): void {
    if (!rawMessage(node)) {
      ts.forEachChild(node, visit)
      return
    }
    const parent = node.parent
    if (ts.isTypeOfExpression(parent)) return
    if (ts.isPropertyAccessExpression(parent) && parent.name.text === 'includes' && ts.isCallExpression(parent.parent)) return
    if (ts.isBinaryExpression(parent) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken].includes(parent.operatorToken.kind)) return
    const statement = ts.findAncestor(node, ts.isStatement) ?? node
    if (statements.has(statement)) return
    statements.add(statement)
    const previous = allowed.delete(statement.getText(source))
    if (previous && legacy && pending.has(legacy.cut)) return
    const expiry = previous && legacy ? `刀 ${String(legacy.cut)} 已到期，` : ''
    const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1
    issues.push(`${client}/${file}:${String(line)}: ${expiry}请通过 errors.ts 的 shownReason(error) 显示错误，不要直接使用原话。`)
  }
  visit(source)
  return issues
}

/** Check the current client without executing any application or reading a user's data. */
export function checkShownReasons(): void {
  const folder = join(root, client)
  const pending = new Set(cutovers.filter(item => existsSync(join(root, 'packages/oa', item.until))).map(item => item.cut))
  const problems: string[] = []
  for (const entry of readdirSync(folder, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !/\.[cm]?[jt]sx?$/u.test(entry.name)) continue
    const path = join(entry.parentPath, entry.name)
    problems.push(...exposedReasons(relative(folder, path).split(sep).join('/'), readFileSync(path, 'utf8'), pending))
  }
  if (problems.length) throw new Error(problems.join('\n'))
}

if (import.meta.main) checkShownReasons()
