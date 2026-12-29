import { parseUserManifest } from '@openatelier/contracts-plugin'

export type CandidateFiles = { bundle: Record<string, string>; source: string }

async function read(file: File, max: number) {
  if (file.size > max) throw new Error(file.name + ' 超出 ' + max / 1024 + ' KiB 限制。')
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer())
  } catch {
    throw new Error(file.name + ' 无法读取，请检查文件和 UTF-8 编码。')
  }
}

/** Only read explicitly declared root files. A development folder may also contain private, unrelated files. */
export async function collectFiles(files: readonly File[], folder: boolean): Promise<CandidateFiles> {
  const root = folder ? files[0]?.webkitRelativePath?.split('/')[0] : ''
  if (folder && (!root || root === '.' || root === '..')) throw new Error('请选择插件所在的文件夹。')
  function find(name: string) {
    const matches = files.filter(file => file.name === name && (!folder || file.webkitRelativePath === root + '/' + name))
    if (matches.length > 1) throw new Error('不能同时选择多个 ' + name + '。')
    if (!matches[0]) throw new Error('缺少 ' + name + '，请一起选择 manifest.json 和清单声明的模块文件。')
    return matches[0]
  }
  const manifest = await read(find('manifest.json'), 32 * 1024)
  const bundle: Record<string, string> = { 'manifest.json': manifest }
  let parsed
  try { parsed = parseUserManifest(JSON.parse(manifest)) }
  catch { throw new Error('manifest.json 格式不正确，请核对用户插件声明。') }
  for (const name of [parsed.frontend, parsed.backend]) {
    if (name) bundle[name] = await read(find(name), 256 * 1024)
  }
  const source = (folder ? '本机文件夹「' + root + '」' : '本机文件') + ' · ' + Object.keys(bundle).join('、')
  return { bundle: Object.freeze(bundle), source }
}

export function chooseFiles(folder: boolean, signal: AbortSignal, select: (files: File[]) => void) {
  const picker = document.createElement('input')
  picker.type = 'file'
  picker.multiple = true
  if (folder) picker.webkitdirectory = true
  else picker.accept = '.json,.mjs'
  picker.addEventListener('change', () => {
    if (picker.files?.length) select([...picker.files])
  }, { signal, once: true })
  picker.click()
}
