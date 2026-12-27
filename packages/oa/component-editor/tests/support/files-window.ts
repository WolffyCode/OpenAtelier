/**
 * The whole window for the suites of the file tree and of files: a real Host and Web build in an isolated home, a real
 * folder of files in it, and a probe plugin that calls `ctx.files` and `ctx.editor` as another plugin would. The window
 * itself is the terminal suites': it takes any probe.
 */
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { Locator, Page } from 'playwright'
import { expect } from 'vitest'
import { cards } from '../../../canvas/tests/support/composition-window.ts'
import {
  openTerminalWindow as openProbedWindow, TERMINAL_PROBE as PROBE, TERMINAL_PROBE_PLUGIN as PROBE_PLUGIN,
} from '../../../component-terminal/tests/support/terminal-window.ts'

/** How long the application may take to answer on a busy machine. */
export const ANSWER_TIMEOUT = 20_000

const PROBE_SOURCE = `
window.__ModuleLoader__.load({id:'${PROBE_PLUGIN}',factory:require=>({
  inject:['files','editor','canvas','slots','settingsPanel'],
  apply(ctx){
    void ctx.loader.await().then(()=>{
      window.${PROBE}={
        openTree:(options)=>ctx.files.open(options),
        setDirectory:(id,directory)=>ctx.files.setDirectory(id,directory),
        tree:(id)=>ctx.files.getSnapshot(id)??null,
        openFile:(options)=>ctx.editor.open(options),
        file:(id)=>ctx.editor.getSnapshot(id)??null,
        openTreeSettings:()=>{
          const id='fixture/files'
          ctx.settingsPanel.registerPage({id,group:'components',look:{plugin:'@openatelier/component-files'},label:()=>id})
          ctx.slots.register({name:'oa.settings.page',key:id},({renderFactorySlot,close})=>renderFactorySlot('settings.section.view',{id:'openatelier.files',close}))
          ctx.settingsPanel.open(id)
        },
        currentFile:()=>ctx.editor.current.getSnapshot()?.path??null,
        watch:(service,id)=>{window.__oaHeard=[];ctx[service].subscribe(id,()=>window.__oaHeard.push(ctx[service].getSnapshot(id)??null))},
        heard:()=>window.__oaHeard,
        tabs:()=>ctx.canvas.components.getSnapshot().filter(tab=>tab.status==='open')
          .map(tab=>({id:tab.id,cardId:tab.cardId,kind:tab.kind,title:tab.title,state:tab.state})),
      }
    })
  }
})})
`

/** A tab as the canvas keeps it. */
export interface Tab {
  readonly id: string
  readonly cardId: string
  readonly kind: string
  readonly title: string
  readonly state: { readonly path?: string; readonly directory?: string }
}

/** What either service answers to an opening. */
export interface Opened {
  readonly status: string
  readonly tabId: string
  readonly cardId: string
  readonly reason?: string
}

/** A file as `ctx.editor` tells it. */
export interface FileFacts {
  readonly path: string
  readonly title: string
  readonly type: string
  readonly status: string
  readonly failure?: { readonly reason: string }
}

/** The two services as the probe calls them from inside the page. */
export class FilesProbe {
  /** @param page - the window. */
  constructor(private readonly page: Page) {}

  /** `ctx.files.open`. */
  openTree(options: { readonly directory?: string; readonly cardId?: string } = {}): Promise<Opened> {
    return this.call('openTree', options)
  }

  /** `ctx.files.setDirectory`. */
  setDirectory(id: string, directory: string): Promise<{ readonly status: string; readonly reason?: string }> {
    return this.call('setDirectory', id, directory)
  }

  /** `ctx.files.getSnapshot`. */
  tree(id: string): Promise<{ readonly tabId: string; readonly directory?: string } | null> {
    return this.call('tree', id)
  }

  /** `ctx.editor.open`. */
  openFile(options: { readonly path: string; readonly line?: number; readonly cardId?: string }): Promise<Opened> {
    return this.call('openFile', options)
  }

  /** `ctx.editor.getSnapshot`. */
  file(id: string): Promise<FileFacts | null> {
    return this.call('file', id)
  }

  /** Open the file tree's own settings, which wait for their page, on one the probe lists for them; once a window. */
  openTreeSettings(): Promise<void> {
    return this.call('openTreeSettings')
  }

  /** The path of `ctx.editor.current`. */
  currentFile(): Promise<string | null> {
    return this.call('currentFile')
  }

  /** Follow a tab through a service's `subscribe`; forgets what an earlier call collected. */
  watch(service: 'files' | 'editor', id: string): Promise<void> {
    return this.call('watch', service, id)
  }

  /** The snapshots heard since {@link watch}. */
  heard(): Promise<readonly ({ readonly status?: string; readonly directory?: string } | null)[]> {
    return this.call('heard')
  }

  /** The open tabs of one kind on the canvas shown. */
  async tabs(kind: 'openatelier.files' | 'openatelier.editor' | 'openatelier.terminal'): Promise<readonly Tab[]> {
    return (await this.call<Tab[]>('tabs')).filter(tab => tab.kind === kind)
  }

  private call<T>(name: string, ...args: readonly unknown[]): Promise<T> {
    return this.page.evaluate(`window.${PROBE}.${name}(...${JSON.stringify(args)})`)
  }
}

/** A window with its probe and the folder its files are in. */
export interface FilesWindow {
  readonly page: Page
  readonly probe: FilesProbe
  /** The folder {@link writeProject} filled. */
  readonly project: string
  /** Another folder, with one file. */
  readonly other: string
  readonly restart: () => Promise<void>
}

/** A PDF of one page that says a word. */
function pdfSaying(word: string): string {
  const stream = `BT /F1 36 Tf 40 100 Td (${word}) Tj ET`
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  let text = '%PDF-1.4\n'
  const offsets = objects.map((object, index) => {
    const offset = text.length
    text += `${index + 1} 0 obj\n${object}\nendobj\n`
    return offset
  })
  const start = text.length
  text += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}`
  return `${text}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`
}

/** A red square as a PNG. */
const SQUARE_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAATklEQVR42u3PMQ0AAAgDsEmb/wtJSOAmaVIDzbSvRUBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEDgsuHaATwYqCyFAAAAAElFTkSuQmCC'

/** The lines of the long source file, each naming itself. */
export const LINES = 400

/** Fill a folder with one file of each format, two folders and a long source file. */
function writeProject(root: string): void {
  mkdirSync(join(root, 'src', '深 一层'), { recursive: true })
  writeFileSync(join(root, 'readme.md'), '# 说明标题\n\n一段 **正文**。\n')
  writeFileSync(join(root, 'notes.txt'), 'plain words\n')
  writeFileSync(join(root, 'page.html'), '<!doctype html><title>t</title><h1>网页标题</h1>')
  writeFileSync(join(root, 'data.csv'), 'name,count\napple,3\n')
  writeFileSync(join(root, 'square.png'), Buffer.from(SQUARE_PNG, 'base64'))
  writeFileSync(join(root, 'paper.pdf'), pdfSaying('OpenAtelier'))
  writeFileSync(join(root, 'src', 'main.ts'), `${Array.from({ length: LINES }, (_, at) => `export const line${at + 1} = ${at + 1}`).join('\n')}\n`)
  writeFileSync(join(root, 'src', '深 一层', '深处.md'), '# 深处\n')
  const office = resolve('scripts/fixtures/office-render')
  for (const extension of ['docx', 'pptx', 'xlsx']) copyFileSync(join(office, `color-blocks.${extension}`), join(root, `blocks.${extension}`))
}

/**
 * Start the application with a folder of files and open the Chinese window.
 * @returns the window, its probe and the two folders.
 */
export async function openFilesWindow(): Promise<FilesWindow> {
  const window = await openProbedWindow(PROBE_SOURCE)
  const project = join(window.home, '工作 目录')
  const other = join(window.home, 'other')
  mkdirSync(project)
  mkdirSync(other)
  writeProject(project)
  writeFileSync(join(other, 'only.md'), '# 另一个\n')
  return { page: window.page, probe: new FilesProbe(window.page), project, other, restart: window.restart }
}

/** Where the window's shots go; a run on another machine names its own folder. */
const SHOTS = process.env.OA_FILES_SHOTS ?? '/tmp/oa-0321/files-editor/shots'
/** How long an arriving card or a closing menu takes to come to rest. */
const SETTLE_MS = 700

/** A shot of the window once what moves has come to rest. */
export async function shoot(page: Page, name: string): Promise<void> {
  await page.waitForTimeout(SETTLE_MS)
  await page.screenshot({ path: join(SHOTS, `${name}.png`) })
}

/** A card by its id. */
export function cardOf(page: Page, cardId: string): Locator {
  return page.locator(`[data-oa-card="${cardId}"]`)
}

/** A row of a tree by its path. */
export function rowOf(tree: Locator, path: string): Locator {
  return tree.locator(`[data-files-path="${path}"] > div > :is(button, [aria-disabled])`)
}

/** The row of a tree's own directory. */
export function rootRowOf(tree: Locator): Locator {
  return tree.locator('[data-files-root-row] [data-files-path] > div > button')
}

/** Ask for a directory in a tree that has one: the button beside its name, and the last row of its menu if it has one. */
export async function askForAnother(page: Page, tree: Locator): Promise<void> {
  const button = tree.locator('[data-oa-files-change]')
  const hasMenu = await button.getAttribute('aria-haspopup') === 'menu'
  await button.click()
  if (hasMenu) await page.getByRole('menuitem', { name: '选择其他文件夹…' }).click()
}

/**
 * 新增卡片 on the empty canvas.
 * @param page - the window.
 * @param spot - where on the canvas; it must be clear of cards and bars.
 * @returns the new card, with its grid.
 */
export async function newCardAt(page: Page, spot: { readonly x: number; readonly y: number }): Promise<Locator> {
  const idsNow = (): Promise<string[]> => page.locator(cards).evaluateAll(all => all.map(card => card.getAttribute('data-oa-card') ?? ''))
  const known = await idsNow()
  await page.mouse.click(spot.x, spot.y, { button: 'right' })
  await page.getByRole('menuitem', { name: '新增卡片' }).click()
  await page.getByRole('menu').waitFor({ state: 'detached' })
  let added: string | undefined
  await expect.poll(async () => {
    added = (await idsNow()).find(id => !known.includes(id))
    return added
  }, { timeout: ANSWER_TIMEOUT }).toBeDefined()
  const card = cardOf(page, added ?? '')
  await card.locator('[data-oa-grid]').waitFor()
  return card
}
