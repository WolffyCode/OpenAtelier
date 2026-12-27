/** Compare the interface table and omissions with the public type of the installed client. */
import ts from 'typescript'
import z from 'zod'

const contract = 'packages/oa/backend-contract/src'
const table = `${contract}/table.ts`
const rowsFile = `${contract}/rows.ts`
const omittedFile = `${contract}/omitted.ts`

/** Resolve the mapped type over keyof DaemonClient, including inherited public methods.
 * @returns Literal types from the contract, not a snapshot or a runtime prototype.
 */
export function clientTypes() {
  const program = ts.createProgram([table], {
    module: ts.ModuleKind.NodeNext, target: ts.ScriptTarget.ESNext, types: [], strict: true, noEmit: true, skipLibCheck: true,
  })
  const checker = program.getTypeChecker()
  const source = program.getSourceFile(table)
  function literals(name: string): Set<string> {
    const alias = source?.statements.find(node => ts.isTypeAliasDeclaration(node) && node.name.text === name)
    const type = alias && checker.getTypeAtLocation(alias)
    if (!type?.isUnion() || !type.types.every(member => member.isStringLiteral())) {
      throw new Error(`${table}: 无法读取 ${name}，请检查官方客户端依赖和类型定义。`)
    }
    return new Set(type.types.map(member => member.value))
  }
  return { methods: literals('PaseoMethod'), reasons: literals('AdaptReason') }
}

const method = z.string().min(1)
const row = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('pass'), method, hooks: z.array(z.enum(['beforeCreate', 'beforeSend'])).optional() }),
  z.strictObject({ kind: z.literal('watch'), method }),
  z.strictObject({ kind: z.literal('adapt'), methods: z.array(method).nonempty(), reasons: z.array(z.string()).nonempty(), isStream: z.literal(true).optional() }),
])
const omission = z.strictObject({ reason: z.string().trim().min(1), methods: z.array(method).nonempty() })

/** Check both directions. Several adapters may need the same method, but none may use an omitted one.
 * @param types Resolved method and adaptation reason unions.
 * @param rows Interface table keyed by public name.
 * @param groups Omissions grouped by reason.
 * @returns All invalid rows, unknown names, conflicts and uncovered methods.
 */
export function checkTable(types: ReturnType<typeof clientTypes>, rows: Record<string, unknown>, groups: readonly unknown[]): string[] {
  const problems: string[] = []
  const seen = new Set<string>()
  for (const [name, value] of Object.entries(rows)) {
    const parsed = row.safeParse(value)
    if (!parsed.success || (parsed.data.kind === 'adapt' && parsed.data.reasons.some(reason => !types.reasons.has(reason)))) {
      problems.push(`${rowsFile}: ${name} 请只写 pass、watch 或带非空 AdaptReason 列表的 adapt，不要在行里写逻辑。`)
      continue
    }
    const entry = parsed.data
    for (const key of entry.kind === 'adapt' ? entry.methods : [entry.method]) {
      if (!types.methods.has(key)) problems.push(`${rowsFile}: ${name} 的 ${key} 不存在，请对照 DaemonClient 修改。`)
      seen.add(key)
    }
  }
  for (const [index, group] of groups.entries()) {
    const parsed = omission.safeParse(group)
    if (!parsed.success) {
      problems.push(`${omittedFile}: 第 ${String(index + 1)} 组请写明不接原因和方法名。`)
      continue
    }
    for (const key of parsed.data.methods) {
      if (!types.methods.has(key)) problems.push(`${omittedFile}: ${key} 不是公开方法，请移除或改名。`)
      if (seen.has(key)) problems.push(`${omittedFile}: ${key} 已接入或重复登记，请移除重复项。`)
      seen.add(key)
    }
  }
  for (const key of types.methods) {
    if (!seen.has(key)) problems.push(`${rowsFile}: 遗漏 ${key}，请接入或在 ${omittedFile} 写明不接原因。`)
  }
  return problems
}
