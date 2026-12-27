/** Check module boundaries and retire the temporary users of the old conversation service. */
import { existsSync, readFileSync } from 'node:fs'
import { DEFAULT_SCHEMA, load, Type } from 'js-yaml'
import ts from 'typescript'
import z from 'zod'
import { git } from '../check-dsh-ledger.ts'

const patch = 'apps/desktop-host/openatelier.patch.yml'
const oa = 'packages/oa/'
const passthrough = `${oa}backend/src/passthrough/`
const oldDirectory = `${oa}agent-directory-paseo/`
const runtime = `${oa}paseo-runtime/`
const sourceFile = /\.[cm]?[jt]sx?$/u
const privateFiles = /paseo\.pid|paseo-owner\.json|worker-owner-endpoint\.json|\bownerEndpoint\b|owner-ipc|daemon\.sock|owner-[^\n]*?\.sock/gu
const oldNames = /\b(?:oaProviderRegistry|ProviderRegistry|ProviderKey|InstanceId|NativeRef)\b/gu
/** Packaging handles the installed files of the official packages by path. It never runs in the product. */
const packagingFile = /^(?:apps\/desktop\/(?:scripts|tests)|openatelier\/scripts)\//u
const contractComparisons = new Set(['agent-labels', 'contract', 'fixtures'].map(name => `${oa}backend-contract/tests/${name}.spec.ts`))
const backendInside = /(?:^@openatelier\/backend(?:\/(?!remote$)|$)|(?:^|\/)backend\/(?:src|lib)\/)/u
const forbiddenModule = /^(?:node:)?(?:fs|fs-extra|graceful-fs|timers|sqlite|sqlite3|better-sqlite3|pg|postgres|mysql2?|mongodb|redis|level|knex|sequelize|prisma|@prisma\/client|drizzle-orm|bun:sqlite|@libsql\/client|typeorm|node-schedule|node-cron)(?:\/|$)/u
const timer = /^(?:setTimeout|setInterval|setImmediate|clearTimeout|clearInterval|clearImmediate)$/u

/** Cutovers are inferred from the actual consumers, never dates, branch names or commit messages. */
interface Transition {
  runtime: boolean
  drafts: boolean
  directory: boolean
}
interface Issue {
  message: string
  allowance?: string
}

// The old runtime and supplier plugin end at cut 1. Remaining directory and probe imports end at cut 7.
function expiry(file: string, transition: Transition): number | undefined {
  if (file.startsWith(runtime)) {
    return transition.runtime ? 1 : undefined
  }
  if (!transition.directory) return undefined
  if (file === `${oa}shell/tests/composition/left-daemon.ts`) return 7
  if (/^packages\/oa\/agent-(?:contracts|directory|directory-paseo|claude|codex)\//u.test(file)) return 7
  if (/^packages\/oa\/(?:canvas|chat-agent-sessions)\/tests\//u.test(file)) return 7
  return undefined
}

function typeOnly(node: ts.Node): boolean {
  if (ts.isExportDeclaration(node)) return node.isTypeOnly
  return ts.isImportDeclaration(node) && node.importClause?.isTypeOnly === true
}

/** The strings naming a module here, wherever they stand: a load can go through a variable, a cast or a helper of its own. */
function namedModule(node: ts.Node): string | undefined {
  if (ts.isStringLiteralLike(node)) return node.text
  if (ts.isTemplateExpression(node)) return node.head.text + node.templateSpans.map(span => span.literal.text).join('')
  return undefined
}

function sharedValue(value: ts.Expression | undefined, type: ts.TypeNode | undefined, constant = false): boolean {
  if (!value) return false
  if (ts.isParenthesizedExpression(value) || ts.isSatisfiesExpression(value) || ts.isNonNullExpression(value)) {
    return sharedValue(value.expression, type, constant)
  }
  if (ts.isAsExpression(value) || ts.isTypeAssertionExpression(value)) return sharedValue(value.expression, value.type, constant)
  if (ts.isConditionalExpression(value)) return sharedValue(value.whenTrue, type, constant) || sharedValue(value.whenFalse, type, constant)
  if (ts.isNewExpression(value)) {
    return !(type && ts.isTypeReferenceNode(type) && type.typeName.getText() === 'ReadonlySet' && value.expression.getText() === 'Set')
  }
  if (ts.isCallExpression(value)) {
    if (value.expression.getText() !== 'Object.freeze') return true
    // Freezing a Map or Set does not prevent writes to its entries.
    return value.arguments.some(argument => sharedValue(argument, undefined, true))
  }
  if (!ts.isArrayLiteralExpression(value) && !ts.isObjectLiteralExpression(value)) return false
  if (!constant && (!type || !/^(?:const$|readonly\s|Readonly[<A-Z])/u.test(type.getText()))) return true
  if (ts.isArrayLiteralExpression(value)) return value.elements.some(item => sharedValue(item, undefined, true))
  return value.properties.some(item => ts.isPropertyAssignment(item) && sharedValue(item.initializer, undefined, true))
}

function mutable(node: ts.Node): boolean {
  if (ts.isPropertyDeclaration(node)) {
    const flags = ts.getCombinedModifierFlags(node)
    if (!(flags & ts.ModifierFlags.Static)) return false
    return !(flags & ts.ModifierFlags.Readonly) || sharedValue(node.initializer, node.type)
  }
  if (ts.isExportAssignment(node)) return sharedValue(node.expression, undefined)
  if (!ts.isVariableDeclarationList(node)) return false
  if (!(node.flags & ts.NodeFlags.Const)) return true
  return node.declarations.some(item => sharedValue(item.initializer, item.type))
}

/** Check a source file, including JS, TypeScript, dependency manifests and private socket names.
 * @param file Repository-relative path.
 * @param text Source before bundling.
 * @param transition Remaining owners of temporary references.
 * @returns Diagnostics with narrow keys for comparison to the original legacy files.
 */
export function checkSource(file: string, text: string, transition: Transition): Issue[] {
  const issues: Issue[] = []
  const deadline = expiry(file, transition)
  function reject(key: string, fix: string, line?: number) {
    const where = line ? `${file}:${String(line)}` : file
    const message = `${where}: ${key}，请${fix}`
    if (!deadline) issues.push({ message })
    else issues.push({ message: `${message}（旧引用到刀 ${String(deadline)} 为止，不许新增）`, allowance: `${file}:${key}` })
  }
  const owner = file.startsWith(`${oa}backend/`) || file.startsWith(`${oa}oa-cli/`)
  const contract = file.startsWith(`${oa}backend-contract/`)
  const forwarding = file.startsWith(passthrough)
  const manifest = file === 'package.json' || file.endsWith('/package.json')
  const examples = file === 'openatelier/scripts/check-backend.test.ts' || file === 'openatelier/scripts/backend-checks/sources.ts'
  if (!examples && (file.includes('parked/deepseek-agent') || text.includes('parked/deepseek-agent'))) {
    issues.push({ message: `${file}: 请移除已删除的内置 agent 目录及引用。` })
  }
  if (!examples && (text.includes('oaBorrowedKernel') || file === `${oa}backend/src/kernel/borrowed.ts`)) {
    const borrower = file.startsWith(oldDirectory) || /^packages\/oa\/backend\/(?:src\/(?:index|kernel\/(?:index|borrowed))\.ts|tests\/)/u.test(file)
    if (!transition.directory || !borrower) issues.push({ message: `${file}: oaBorrowedKernel 只供旧转接使用，刀 7 到期，请改走后端接口。` })
  }
  if (file.startsWith(oa)) {
    for (const [name] of text.matchAll(oldNames)) reject(name, '移除多内核类型，使用后端服务的对话编号和接口。')
  }
  if (!owner && !examples) {
    for (const [name] of text.matchAll(privateFiles)) reject(name, '改由 backend 管理私有进程和套接字。')
  }
  if (manifest && !owner && text.includes('@getpaseo')) {
    const fields: Record<string, unknown> = JSON.parse(text)
    for (const [field, value] of Object.entries(fields)) {
      if (contract && field === 'devDependencies') continue
      for (const [name] of JSON.stringify(value).matchAll(/@getpaseo\/[\w.-]+/gu)) {
        reject(`${field}: ${name}`, '把依赖移入 backend 或 oa-cli；backend-contract 仅可为类型声明开发依赖。')
      }
    }
  }
  if (!sourceFile.test(file) || packagingFile.test(file)) return issues
  const checkOfficial = !owner && !contractComparisons.has(file) && text.includes('@getpaseo')
  const checkInternal = !file.startsWith(`${oa}backend/`) && !file.includes('/tests/') && text.includes('backend')
  if (!forwarding && !checkOfficial && !checkInternal) return issues
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  function visit(node: ts.Node, local: boolean) {
    const line = () => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1
    const name = namedModule(node)
    const isType = name !== undefined && typeOnly(node.parent)
    if (checkOfficial && name?.includes('@getpaseo') && !(contract && isType)) {
      const how = isType ? '类型引用' : '运行时引用'
      reject(`${how} ${name}`, '改用 backend-contract；只有 backend、oa-cli 可加载官方包，契约包只许 import type 或 export type。', line())
    }
    if (checkInternal && !isType && name && backendInside.test(name)) {
      reject(`直接引用 ${name}`, '改走 ctx.oaBackend；后端包里只有 remote 给窗口用。', line())
    }
    if (forwarding) {
      if (name && forbiddenModule.test(name)) reject(name, '移除文件、数据库或定时器依赖。', line())
      const bracket = ts.isStringLiteralLike(node) && ts.isElementAccessExpression(node.parent)
      const timed = (ts.isIdentifier(node) || bracket) && timer.test(node.text)
      if (timed || (ts.isPropertyAccessExpression(node) && node.getText() === 'AbortSignal.timeout')) {
        reject('定时器', '让调用方控制时限。', line())
      }
      if (!local && mutable(node)) reject('模块可变状态', '将状态放回单次调用或订阅。', line())
    }
    const childLocal = local || ts.isFunctionLike(node)
    ts.forEachChild(node, child => { visit(child, childLocal) })
  }
  visit(source, false)
  return issues
}

/** @param current Findings in one file.
 * @param previous Findings in the same file before migration.
 * @returns Only new occurrences, and every expired one.
 */
export function outstanding(current: Issue[], previous: Issue[]): string[] {
  const left = new Map<string, number>()
  for (const { allowance } of previous) {
    if (allowance) left.set(allowance, (left.get(allowance) ?? 0) + 1)
  }
  const problems: string[] = []
  for (const { allowance, message } of current) {
    const count = allowance && left.get(allowance)
    if (allowance && count) left.set(allowance, count - 1)
    else problems.push(message)
  }
  return [...new Set(problems)]
}

/** @param rows Deployment overrides in application order.
 * @param transition Sources still in service.
 * @returns Overrides required after a cutover.
 */
export function checkTransition(rows: { id?: string | undefined; disabled?: unknown }[], transition: Transition): string[] {
  if (transition.drafts || rows.findLast(item => item.id === 'agent-loop')?.disabled === true) return []
  return [`${patch}: agent-loop 在刀 4 到期，请在新对话换线时设为 disabled: true。`]
}

/** @param baseline Reviewed tree before migration; no new file, import target or occurrence may inherit a waiver.
 * @returns Findings and whether the old supplier config must still be checked.
 */
export function checkSources(baseline: string) {
  const schema = DEFAULT_SCHEMA.extend([new Type('tag:yaml.org,2002:js', { kind: 'scalar' })])
  const rows = z.array(z.object({
    id: z.string().optional(), disabled: z.unknown().optional(),
    insert: z.array(z.object({ id: z.string() })).optional(),
  })).parse(load(readFileSync(patch, 'utf8'), { schema }))
  const mounted = new Set(rows.flatMap(row => row.insert?.map(item => item.id) ?? []))
  const sessions = `${oa}component-chat/src/client/sessions.ts`
  const transition = {
    runtime: mounted.has('oa-paseo-runtime') && existsSync(`${runtime}package.json`),
    drafts: existsSync(sessions) && readFileSync(sessions, 'utf8').includes('.connectWorkspace(')
      && existsSync(`${oa}chat-content-embedded/src/client/directory-change.ts`),
    directory: mounted.has('oa-agent-directory-paseo') && existsSync(`${oldDirectory}package.json`)
      && existsSync(`${oa}agent-directory/src/index-store.ts`),
  }
  const problems = checkTransition(rows, transition)
  const original = new Set(git('ls-tree', '-r', '--name-only', '-z', baseline, '--', 'packages/oa', 'apps/desktop/tests').split('\0'))
  const files = git('ls-files', '-z', '--cached', '--others', '--exclude-standard').split('\0')
  for (const file of files) {
    const plugin = file === 'paseo-plugin.json' || file.endsWith('/paseo-plugin.json')
    if (!plugin && !sourceFile.test(file) && !file.endsWith('package.json') && !file.includes('parked/deepseek-agent')) continue
    if (!existsSync(file)) continue
    if (plugin) {
      const supplier = transition.runtime && file === `${runtime}plugin/paseo-plugin.json`
      if (!supplier || readFileSync(file, 'utf8').trimEnd() !== git('show', `${baseline}:${file}`).trimEnd()) {
        problems.push(`${file}: 请删除未经批准的插件清单，刀 1 前只允许原有提供方插件。`)
      }
    }
    const current = checkSource(file, readFileSync(file, 'utf8'), transition)
    if (!current.length) continue
    const previous = original.has(file) && current.some(issue => issue.allowance)
      ? checkSource(file, git('show', `${baseline}:${file}`), transition) : []
    problems.push(...outstanding(current, previous))
  }
  return { problems, legacy: transition.runtime }
}
