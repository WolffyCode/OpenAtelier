import {
  apiWire, parseCatalog, PluginContractError, validateValue, type ApiDeclaration, type Schema,
} from '@openatelier/contracts-plugin'
import { CommandError, exchange, type Request } from './transport.ts'

export type CommandResult = { code:number; stdout:string; stderr:string }
type Session = (request: Request) => Promise<unknown>
const syntax = (message: string) => new CommandError('oa:error.invalid',message)
const notFound = () => new CommandError('oa:error.not-found','当前没有这条命令。请用 oa --help 查看可用命令')

function parse(text: string): unknown {
  try { return JSON.parse(text) } catch { throw syntax('请输入有效的 JSON') }
}

function scalar(type: Schema, text: string) {
  if (type.nullable && text === 'null') return null
  if (type.type === 'string') return text
  return parse(text)
}

function argumentsOf(api: ApiDeclaration, words: string[]) {
  if ('method' in api) {
    if (words.length) throw syntax('这条命令不接受参数')
    return []
  }
  if (words[0] === '--input' && words.length === 2) return validateValue(api.input,parse(words[1]!))
  const input: Record<string,unknown> = {}
  for (let index=0; index<words.length; index+=2) {
    const flag = words[index]!
    const name = flag.slice(2)
    const fields = api.input.properties ?? {}
    if (!flag.startsWith('--') || !Object.hasOwn(fields,name)) throw syntax('未知参数，请用 --help 查看命令格式')
    if (Object.hasOwn(input,name)) throw syntax('重复参数 '+flag)
    const raw = words[index+1]
    if (raw === undefined) throw syntax('缺少参数值 '+flag)
    input[name] = scalar(fields[name]!,raw)
  }
  return validateValue(api.input,input)
}

function describe(type: Schema): string {
  const available = type.enum?.map(item => JSON.stringify(item)).join('|')
  const label = available ?? type.type
  if (type.type === 'array' && type.items) return describe(type.items)+'[]'
  return type.nullable ? label+'|null' : label
}

function help(apis: ApiDeclaration[], exact: boolean) {
  const lines = ['OpenAtelier','用法　oa <命令> [--参数 值] [--json]','也可用 --input 传入完整 JSON 对象。','']
  for (const api of apis) {
    const path = api.command!.join(' ')
    lines.push('  oa '+path+'    '+api.summary)
    if ('method' in api) lines.push('  Paseo　'+api.method)
    if (!exact) continue
    lines.push('  接口　'+api.id,'  权限　'+api.permission)
    if ('method' in api) continue
    for (const [key,type] of Object.entries(api.input.properties ?? {})) {
      const required = api.input.required?.includes(key) ? '必填' : '选填'
      lines.push('    --'+key+' <'+describe(type)+'>  '+required+'  '+(type.description ?? ''))
    }
    lines.push('  返回　'+JSON.stringify(api.output))
  }
  return lines.join('\n')
}

function exitCode(code: string) {
  switch (code) {
    case 'oa:error.invalid': return 2
    case 'oa:error.forbidden': case 'oa:error.unauthorized': return 3
    case 'oa:error.not-found': return 4
    case 'oa:error.conflict': return 5
    case 'oa:error.unconfirmed': return 6
    default: return 1
  }
}
function safe(text: string) {
  return text.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/gu,'')
}

/** Fetch the live, authorized catalog anew for each invocation. The CLI never owns business operations. */
export async function execute(args: string[], send: Session): Promise<CommandResult> {
  let json = false
  try {
    const words: string[] = []
    let asking = false
    for (let i=0; i<args.length; i++) {
      const word = args[i]!
      if (word === '--json') { json = true; continue }
      if (word === '--help' || word === '-h') { asking = true; continue }
      words.push(word)
      if (word.startsWith('--') && args[i+1] !== undefined) words.push(args[++i]!)
    }
    const dash = words.findIndex(word => word.startsWith('-'))
    const path = words.slice(0,dash < 0 ? words.length : dash)
    if (path[0] === 'help') { asking = true; path.shift() }
    if (!path.length && dash !== -1) throw syntax('请先指定命令')
    const snapshot = parseCatalog(await send({method:apiWire.list}))
    const apis = snapshot.apis.filter(api => api.command && api.type === 'call' && path.every((part,i) => api.command?.[i] === part))
      .sort((left,right) => left.command!.join(' ').localeCompare(right.command!.join(' ')))
    const exact = apis.find(api => api.command!.length === path.length)
    if (!apis.length && path.length) throw notFound()
    if (asking || !path.length || (!exact && dash < 0)) {
      const text = json ? JSON.stringify({revision:snapshot.revision,commands:apis}) : help(apis,!!exact)
      return {code:0,stdout:text+'\n',stderr:''}
    }
    if (!exact) throw notFound()
    const input = argumentsOf(exact,dash < 0 ? [] : words.slice(dash))
    const result = await send({method:apiWire.invoke,id:exact.id,input})
    const value = 'method' in exact ? result : validateValue(exact.output,result)
    const display = json ? JSON.stringify(value) : JSON.stringify(value,null,2)
    return {code:0,stdout:display+'\n',stderr:''}
  } catch (error) {
    const failure = error instanceof CommandError || error instanceof PluginContractError
      ? error : new CommandError('oa:error.internal','无法完成命令')
    return commandFailure(failure, json)
  }
}

export function commandFailure(failure: { code: string; message: string }, json: boolean): CommandResult {
  const message = safe(failure.message).replace(/\n/gu, ' ')
  const error = failure instanceof CommandError && failure.remote ? failure.remote : {code:failure.code,message}
  const output = json ? JSON.stringify({ok:false,error}) : failure.code+'　'+message
  return {code:exitCode(failure.code),stdout:'',stderr:output+'\n'}
}

export function runCommand(root: string, args: string[]) {
  return execute(args,request => exchange(root,request))
}
