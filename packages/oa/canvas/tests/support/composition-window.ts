/**
 * The whole canvas window for the browser-driven suites (composition.e2e.ts for the cards, canvas-shell.e2e.ts for the
 * canvas and the shell): a real Host and Web build in an isolated home, a probe plugin, and the helpers that open
 * sessions and type into them the way a person does.
 * @module
 */
import { CHAT_SCENES } from '@openatelier/component-chat/contract'
import type { McpServerInput } from '@openatelier/agent-contracts/extensions'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { chromium, type Locator, type Page } from 'playwright'
import { expect, onTestFinished } from 'vitest'
import { chooseByPath } from '../../../file-picker/tests/support/pick.ts'
import { isolatedEnvironment, startCanvasWeb } from '../../../shell/tests/composition/isolation.ts'
import { endSandbox } from '../../../shell/tests/composition/sandbox-end.ts'
import { additions, disabled, required } from '../../../shell/tests/composition/roster.ts'

/** A scene supplied only by the test plugin. */
export const NOTE_SCENE = 'fixture/note'
/** A scene the probe's code viewer opens and no component shows. */
export const ORPHAN_SCENE = 'fixture/orphan'

/** One more plugin row the window's Host loads; one without a name changes a row the product has. */
interface PluginRow { readonly id: string; readonly name?: string; readonly config?: object; readonly disabled?: true }

/**
 * For a window whose agent is played: the stand-in for the backend service, Claude as the only agent, and the product's
 * rows off that would start a paseo service. The plugin that plays the agent comes after these.
 */
export const playedPaseo: readonly PluginRow[] = [
  ...['backend', 'paseo-runtime', 'agent-directory-paseo', 'agent-claude', 'agent-codex']
    .map(part => ({ id: 'oa-' + part, disabled: true } as const)),
  { id: 'oa-agent-directory', config: { agents: [{ id: 'claude-code', label: 'Claude', icon: 'claude' }] } },
  { id: 'fixture-backend', name: join(import.meta.dirname, '../../../backend/tests/support/stand-in.ts') },
]

/**
 * Who answers in the window: `fixed` and `script` are the stand-in for Claude (canvas-agent.mjs), which answers with
 * `reply` or `scriptedReply`, and with the scenarios messages name; `own` leaves the agents to the suite and the product.
 */
export type WindowAgent = 'fixed' | 'script' | 'own'

function standIn(line: string): PluginRow[] {
  return [
    ...playedPaseo, { id: 'canvas-agent', name: join(import.meta.dirname, 'canvas-agent.mjs'), config: { line } },
  ]
}

function overlay(home: string, agent: WindowAgent, plugins: readonly PluginRow[] = []) {
  const root = join(home, 'probe')
  mkdirSync(root)
  const name = '@fixture/oa-probe'
  writeFileSync(join(root, 'package.json'), JSON.stringify({
    name, version: '1.0.0', type: 'module', exports: { '.': './index.js', './client': './client.js' },
    dsh: { client: { platform: 'web', inject: ['@openatelier/shell', '@deepseek-ai/dsh-client-ui-context-menu'] } },
  }))
  writeFileSync(join(root, 'index.js'), 'export function apply() {}')
  writeFileSync(join(root, 'client.js'), `window.__ModuleLoader__.load({id:'@fixture/oa-probe',factory:require=>({
    inject:['slots','canvas','canvases','uiWorkspace','sidebarRight','hostStatus','toasts','confirm','search','shortcuts','notices','contextMenus','sessions','workspaces','settingsPanel','pluginIcons'],apply(ctx){
      void ctx.loader.await().then(()=>{
        const slots=ctx.slots
        let releaseTreeItem
        const filledSections=new Set()
        window.__OA_PROBE__={
          failNextChat:()=>{
            const sessions=ctx.sessions
            const retain=sessions.retain
            let failed
            sessions.retain=function(target,options){
              if(options.source==='oaCanvasContent' && (failed===undefined || failed===target)){
                failed=target
                throw new Error('fixture chat failure')
              }
              return retain.call(this,target,options)
            }
            window.__OA_PROBE__.recoverChat=()=>{sessions.retain=retain}
          },
          treeChildren:()=>Object.values(ctx.sessions.list.getSnapshot().byId).filter(row=>row.origin==='subagent')
            .map(({id,parentId})=>({id,parentId})),
          legacyTreeItem:()=>slots.inject('sidebar.workspaces.session.menu.item',()=>slots.register(
            {name:'sidebar.workspaces.session.menu.item',id:'fixture.legacy',order:700},
            ({sessionId,displayTitle,useMenuOpenState})=>{
              const [open,setOpen]=useMenuOpenState()
              return open?require('react').createElement('button',{type:'button',role:'menuitem',
                onClick:()=>{document.body.dataset.legacySession=sessionId;setOpen(false)}},'Legacy '+displayTitle):null
            })),

          treeItem:enabled=>{
            releaseTreeItem?.()
            releaseTreeItem=enabled?ctx.contextMenus.register({
              id:'fixture.tree',target:'session',order:800,
              resolve:()=>[{id:'sample',label:'Linear LIN-57',run:()=>{document.body.dataset.treePlugin='selected'}}],
            }):undefined
          },
          required:window.__DSH_BOOT__.required,
          ready:()=>ctx.uiWorkspace.defaultWorkspace()!==undefined,
          sessions:()=>ctx.canvas.components.getSnapshot().map(row=>[row.id,row.state.target?.session]),
          openAgain:session=>ctx.canvas.open({scene:'${CHAT_SCENES.conversation}',target:{target:{type:'session',session}}},
            {userInitiated:true,inNewCard:true}).then(result=>result.status),
          openSession:session=>ctx.canvas.open({scene:'${CHAT_SCENES.conversation}',target:{target:{type:'session',session}}},
            {userInitiated:true}).then(result=>result.status),
          registerBarFixtures:count=>{
            for(let i=0;i<count;i++){
              const id='fixture.bar.'+i
              slots.inject('oa.shell.bar.button',()=>slots.register(
                {name:'oa.shell.bar.button',id,label:()=>id,order:i},
                ()=>require('react').createElement('button',{'aria-label':id,'data-oa-bar-icon-button':''},i)
              ))
            }
          },
          hostLink:()=>ctx.hostStatus.local.status.getSnapshot().state,
          canvases:()=>({current:ctx.canvases.current.getSnapshot(),list:ctx.canvases.list.getSnapshot(),trash:ctx.canvases.trash.getSnapshot(),
            menu:ctx.canvases.menu.getSnapshot()??null,removal:ctx.canvases.removal.getSnapshot()??null}),
          cardName:id=>ctx.canvas.cardNameOf(id)?.name,
          switchTo:id=>ctx.canvases.switchTo(id),
          restore:id=>ctx.canvases.restore(id),
          setMode:mode=>ctx.canvases.setMode(ctx.canvases.current.getSnapshot(),mode),
          showUndo:(text,ms)=>{window.__OA_UNDONE__=0;ctx.toasts.show({kind:'undo',text,ms,onUndo:()=>{window.__OA_UNDONE__+=1}})},
          ask:(request)=>{window.__OA_ANSWER__=null;void ctx.confirm.ask(request).then(answer=>{window.__OA_ANSWER__=answer})},
          searchTab:(id,titles)=>{const items=titles.map((title,at)=>({id:id+at,keys:{title}}));const list={getSnapshot:()=>items,subscribe:()=>()=>{}};
            window.__OA_OPENED__=window.__OA_OPENED__??[];ctx.search.register({id,tab:()=>id,placeholder:()=>'search '+id,candidates:()=>list,recent:()=>items,
            row:()=>({icon:'g-note'}),openTargets:()=>[],open:(item,how)=>{window.__OA_OPENED__.push([item.id,how.into])},describeOpen:()=>({icon:'g-note',text:'open '+id}),emptyHint:()=>undefined})},
          findInFocused:()=>{window.__OA_FOUND__=0;ctx.search.registerFind(ctx.canvas.focused.getSnapshot().componentId,()=>{window.__OA_FOUND__+=1})},
          codeViewer:(withNotes=false)=>{ctx.pluginIcons.register('@fixture/code',{glyph:'g-code',color:'lime'});ctx.canvas.registerType({implementation:'@fixture/oa-probe#code',kind:'fixture.code',priority:'extension',label:()=>'Code',
            plugin:'@fixture/code',defaultSize:{w:420,h:300},host:'client',multiple:true,identity:state=>state.note,
            mergeSame:present=>present,
            state:{safeParse:value=>typeof value?.note==='string'?{success:true,data:value}:{success:false,error:new Error('not a note')}},
            ...(withNotes?{opens:[
              {scene:'${NOTE_SCENE}',label:()=>'Note',look:{icon:'oi/general/newFile',color:'apricot-light'},rule:'pin'},
              {scene:'${CHAT_SCENES.web}',label:()=>'Web',look:{icon:'oi/general/web',color:'orchid'},rule:'new'},
              {scene:'${ORPHAN_SCENE}',label:()=>'Orphan',look:{icon:'oi/general/web',color:'orchid'},rule:'pin'},
            ]}:{}),
            accepts:{'${CHAT_SCENES.code}':target=>({note:target.address}),
              ...(withNotes?{'${NOTE_SCENE}':target=>({note:target.note})}:{})}})},
          codeCard:async (notes,near)=>{
            const code=address=>({scene:'${CHAT_SCENES.code}',target:{address}})
            const {cardId}=await ctx.canvas.open(code(notes[0]),{near,inNewCard:true,userInitiated:true})
            for(const note of notes.slice(1)) await ctx.canvas.open(code(note),{card:cardId,alwaysNew:true,userInitiated:true})
            return cardId
          },
          draftCard:()=>{ctx.pluginIcons.register('@fixture/draft',{glyph:'g-note',color:'apricot'});ctx.canvas.registerType({implementation:'@fixture/oa-probe#draft',kind:'fixture.draft',label:()=>'Draft',
            plugin:'@fixture/draft',defaultSize:{w:420,h:300},host:'client',multiple:true,identity:state=>state.note,
            state:{safeParse:value=>typeof value?.note==='string'?{success:true,data:value}:{success:false,error:new Error('not a note')}},
            accepts:{},unfinished:()=>({getSnapshot:()=>({kind:'unsaved',detail:'1 change'}),subscribe:()=>()=>{}})})
            return ctx.canvas.createCard({first:{kind:'fixture.draft',mode:'state',state:{note:'draft'}},userInitiated:true}).then(result=>result.status)},
          plainTabs:()=>{ctx.pluginIcons.register('@fixture/plain',{glyph:'g-note',color:'lime'});ctx.canvas.registerType({implementation:'@fixture/oa-probe#plain',kind:'fixture.plain',label:()=>'Plain',
            plugin:'@fixture/plain',defaultSize:{w:420,h:300},host:'client',multiple:true,identity:state=>state.note,
            state:{safeParse:value=>typeof value?.note==='string'?{success:true,data:value}:{success:false,error:new Error('not a note')}},
            accepts:{}})
            const plain=note=>({kind:'fixture.plain',mode:'state',state:{note}})
            return ctx.canvas.createCard({first:plain('one'),userInitiated:true})
              .then(opened=>ctx.canvas.addComponent(opened.cardId,plain('two'),{userInitiated:true}).then(()=>opened.cardId))},
          openSettingsSection:section=>{
            const id='fixture/'+section
            if(!filledSections.has(section)){
              filledSections.add(section)
              ctx.settingsPanel.registerPage({id,group:'components',look:{icon:'lucide/settings'},label:()=>id})
              slots.register({name:'oa.settings.page',key:id},({renderFactorySlot,close})=>renderFactorySlot('settings.section.view',{id:section,close}))
            }
            ctx.settingsPanel.open(id)
          },
          carry:({plugin,server,instructions})=>new Promise((resolve,reject)=>{
            ctx.inject(['remote','remote.oaAgentExtensions','hosts'],scope=>{
              const library=scope.remote.oaAgentExtensions,host=scope.hosts.local
              const done=result=>{if(!result.ok) throw new Error(result.error.message);return result.value}
              const add=async()=>{
                if(plugin!==undefined){
                  const {fingerprint}=done(await library.inspectPlugin(host,plugin))
                  const {id}=done(await library.addPlugin(host,plugin,fingerprint))
                  done(await library.setPluginEnabled(host,id,true))
                }
                if(server!==undefined) done(await library.saveMcpServer(host,{...server,enabled:true}))
                if(instructions!==undefined) done(await library.setInstructions(host,instructions))
              }
              add().then(resolve,reject)
            })
          }),
          keysOf:id=>ctx.shortcuts.catalog.getSnapshot().find(entry=>entry.id===id)?.keys??[],
          notify:post=>{
            if(window.__OA_NOTICES__===undefined){
              const channel=ctx.notices.channel('@fixture/oa-probe')
              channel.registerKind({kind:'fixture.replied',level:'info',icon:'github/comment',tone:'primary',defaultEvent:()=>'replied'})
              channel.registerKind({kind:'fixture.approval',level:'action',icon:'status/warning',tone:'attention',defaultEvent:()=>'needs approval',goLabel:()=>'Go and approve'})
              channel.registerKind({kind:'fixture.question',level:'action',icon:'status/warning',tone:'attention',defaultEvent:()=>'has a question',goLabel:()=>'Go and answer'})
              channel.registerKind({kind:'fixture.synced',level:'quiet',icon:'github/comment',tone:'muted',defaultEvent:()=>'synced'})
              window.__OA_NOTICE_ACTIONS__=[]
              channel.onAction(event=>{window.__OA_NOTICE_ACTIONS__.push([event.id,event.actionId])})
              window.__OA_NOTICES__=channel
            }
            window.__OA_NOTICES__.post(post)
          },
          resolveNotice:(id,outcome)=>window.__OA_NOTICES__.resolve(id,outcome),
          view:()=>({visible:[...ctx.canvas.view.visible.getSnapshot()],seen:[...ctx.canvas.view.seen.getSnapshot()]}),
          createCards:points=>points.reduce((done,at)=>done.then(()=>ctx.canvas.createCard({at,userInitiated:false})),Promise.resolve()),
          openIn:(origin,address)=>ctx.sidebarRight.openResourceIn(origin,address),
          openBeside:(origin,address)=>ctx.sidebarRight.openResourceIn(origin,address,{preferNewPane:true}),
          pointAt:(origin,address)=>ctx.sidebarRight.pointResource(address,{origin}),
          orphan:()=>ctx.canvas.open({scene:'${ORPHAN_SCENE}',target:{}},{userInitiated:true}),
          addresses:origin=>{
            const nav=ctx.sidebarRight
            const prefix='dsh-resource://file/session/'+encodeURIComponent(origin)+'/'
            nav.openResource(prefix+'one',{origin})
            nav.openContent('file',{},{origin})
            nav.openTab('browser',{origin,trigger:'auto'})
            nav.openResourceIn(origin,prefix+'two')
            nav.openTabIn(origin,'browser')
          },
          states:Object.fromEntries(Array.from(ctx.loader.entries(), e=>[e.options.name,e.fiber?.state])),
          root:slots.entries('root').map(e=>e.module),
          content:slots.snapshot('factory:conversation.content').length===1,
          children:['hero.workspace','view','composer.dock'].map(k=>slots.entries('conversation.'+k).length)
        }
      })
    }
  })})`)
  const patch = join(root, 'probe.yml')
  const lines = { fixed: [reply], script: [scriptedReply], own: [] }[agent]
  const rows = [...lines.flatMap(standIn), ...plugins]
  const insert: PluginRow[] = [{ id: 'oa-probe', name: join(root, 'index.js') }, ...rows.filter(row => row.name !== undefined)]
  const changed = rows.filter(row => row.name === undefined)
  // What a suite throws away goes to a folder of its own, never to the trash of whoever runs it.
  const files: PluginRow = { id: 'oa-component-files', config: { trashFolder: join(home, 'trash'), clipboardName: `openatelier-test-${basename(home)}` } }
  writeFileSync(patch, JSON.stringify([{ insert }, files, ...changed]))
  return patch
}

/** The probe plugin's overlay, for scripts that start the window themselves (screenshots). */
export { overlay as probeOverlay }

/** The canvas list as the probe reads it from the window's model. */
export interface CanvasListProbe {
  current: string
  list: { id: string; name: string; isDefault: boolean; cardCount: number }[]
  trash: { id: string; name: string }[]
  menu: { page: string; selected?: string } | null
  removal: { canvasId: string; refused?: string } | null
}

/** The canvas list commands the probe sends the way the menu will, each about one canvas. */
export type ProbeCanvasCommand = 'switchTo' | 'restore'

/** What the probe plugin above puts on the page's window, for the suites to read inside `page.evaluate`. */
interface OaProbe extends Record<ProbeCanvasCommand, (canvasId?: string) => unknown> {
  /** Register or withdraw a Session menu contribution while the menu is open. */
  treeItem(enabled: boolean): void
  legacyTreeItem(): void
  /** The conversations others started, each with the one that did. */
  failNextChat(): void
  recoverChat(): void
  treeChildren(): { id: string; parentId: string }[]
  required: string[]
  ready(): boolean
  sessions(): [string, string | undefined][]
  openAgain(session: string): Promise<string>
  /** Open a Session as the user does from a link, in no new card: several cards showing it ask which (S9, A2). */
  openSession(session: string): Promise<string>
  registerBarFixtures(count: number): void
  hostLink(): string
  canvases(): CanvasListProbe
  /** A card's name as the card head, the menus and the link panel write it (卡片实现规格 8.1). */
  cardName(cardId: string): string | undefined
  /** Switch the canvas shown's mode the way the zoom menu will (S14 三); resolves once switched or answered no. */
  setMode(mode: 'free' | 'right' | 'down' | 'fixed'): Promise<void>
  showUndo(text: string, ms: number): void
  ask(request: unknown): void
  searchTab(id: string, titles: readonly string[]): void
  findInFocused(): void
  /**
   * Register a code viewer that takes code links before the product's own file component does; `withNotes` has it open
   * notes, web addresses and a scene nothing shows.
   */
  codeViewer(withNotes?: boolean): void
  /** Open another code card, with one tab per address even when the first is already open elsewhere. */
  codeCard(notes: readonly string[], near?: string): Promise<string>
  /** Open blank cards at world points, one after another, as the canvas would place them. */
  createCards(points: readonly { x: number; y: number }[]): Promise<unknown>
  /** Open the settings on a page of the probe's own that draws one of the sections no page has taken over yet. */
  openSettingsSection(section: string): void
  /** Give the agents of new sessions what the user keeps for them, turned on, without going through a page. */
  carry(extensions: CarriedExtensions): Promise<void>
  /** The keys the shortcut registry gives a command now, as its tips and menus show them. */
  keysOf(command: string): string[]
  /**
   * Post a notice as a plugin does (E6), from the probe's own channel: kinds `fixture.replied` (info),
   * `fixture.approval` and `fixture.question` (action), `fixture.synced` (quiet); the buttons pressed land in
   * `__OA_NOTICE_ACTIONS__`.
   */
  notify(post: unknown): void
  /** Resolve an action notice the probe posted, saying what came of it. */
  resolveNotice(id: string, outcome: string): void
  /** Open a card whose only tab has not saved: closing it asks first (K8). */
  draftCard(): Promise<string>
  /** Open a card with two tabs of a plain kind; resolves with the card's id. */
  plainTabs(): Promise<string>
  openIn(origin: string, address: string): void
  openBeside(origin: string, address: string): void
  pointAt(origin: string, address: string | undefined): void
  orphan(): Promise<unknown>
  addresses(origin: string): void
  states: Record<string, number>
  root: string[]
  content: boolean
  children: number[]
}

declare global {
  // The probe script above writes these; declaring them once here keeps every suite reading the same shape.
  interface Window {
    __OA_PROBE__: OaProbe
    __OA_UNDONE__?: number
    __OA_ANSWER__?: boolean | null
    __OA_OPENED__?: [string, string][]
    __OA_FOUND__?: number
    /** The probe's notice channel, made on its first notice. */
    __OA_NOTICES__?: { post(post: unknown): void; resolve(id: string, outcome?: string): void }
    /** The notice buttons pressed, as [notice id, action id]. */
    __OA_NOTICE_ACTIONS__?: [string, string][]
    /** The lengths of the slides the canvas list's rows play while one is dragged, as a test watches them. */
    __slides?: number[]
    /** The durations of the long animation frames a test watches for. */
    __longFrames?: number[]
  }
}

/** What the boot check reads of the probe: plain values, which survive the trip out of the page. */
type ProbeFacts = Pick<OaProbe, 'states' | 'root' | 'content' | 'children' | 'required'>

export const cards = '[data-oa-card]'
export const editor = '[data-composer-input][contenteditable=true]'
export const focus = editor + ':focus'
/** What the stand-in answers in a `fixed` window, and in a `script` one. */
export const reply = 'canvas test reply'
export const scriptedReply = 'script completed'

export async function verifyBoot(page: Page) {
  await page.waitForFunction('!!window.__OA_PROBE__')
  await page.locator('[data-oa-canvas]').waitFor()
  await page.waitForFunction('window.__OA_PROBE__.ready()')
  expect(await page.evaluate(() => [document.documentElement.dataset.dsThemeSource, document.body.hasAttribute('data-ds-dark-theme')]))
    .toEqual(['dark', true])
  const probe = await page.evaluate<ProbeFacts>('window.__OA_PROBE__')
  const inactive = disabled.map(id => '@deepseek-ai/dsh-client-' + id.replace(/^client-/u, '').replace(/^entry-/u, 'ui-entry-'))
  for (const name of inactive) expect(probe.states[name], name).toBeUndefined()
  for (const name of [...additions.map(row => row.name), '@openatelier/ui-brand']) {
    const file = join(import.meta.dirname, '../../..', name.slice('@openatelier/'.length), 'package.json')
    const manifest = JSON.parse(readFileSync(file, 'utf8')) as { dsh: { client: { inject?: string[] } } }
    for (const provider of manifest.dsh.client.inject ?? []) expect(inactive, name).not.toContain(provider)
  }
  expect(Object.entries(probe.states).filter(([, state]) => state !== 2)).toEqual([])
  expect(probe.root).toEqual(['@openatelier/shell'])
  expect(probe.content).toBe(true)
  expect(probe.children).toHaveLength(3)
  expect(probe.children.every(count => count > 0)).toBe(true)
  expect(probe.required.sort()).toEqual([...required].sort())
  for (const name of [...required, '@openatelier/ui-brand', '@deepseek-ai/dsh-client-ui-workspace',
    '@deepseek-ai/dsh-client-ui-sidebar-right', ...['agent-loop', 'shell', 'subagent', 'web-search']
      .map(id => '@deepseek-ai/dsh-client-ui-settings-' + id)]) {
    expect(probe.states[name], name).toBe(2)
  }
  expect(Object.keys(probe.states).some(name => name.includes('liveshare'))).toBe(false)
}

/** What `__OA_PROBE__.carry` gives to agents: the directory of a plugin, one MCP server and the shared instructions. */
export interface CarriedExtensions {
  readonly plugin?: string
  readonly server?: Pick<McpServerInput, 'name' | 'transport'>
  readonly instructions?: string
}

/** The sections of settings that wait for their page: each is drawn by its owner, but nothing in the product opens it. */
export type WaitingSettingsSection = 'general' | 'models'

/**
 * Open one of the settings sections no page has taken over yet, on a page the probe lists for it.
 * @param page - the window.
 * @param section - the section's registration id.
 * @returns the panel.
 */
export async function openSettingsSection(page: Page, section: WaitingSettingsSection): Promise<Locator> {
  await page.evaluate((id) => { window.__OA_PROBE__.openSettingsSection(id) }, section)
  const panel = page.locator('[data-shortcut-modal=settings]')
  await panel.locator(`[data-oa-settings-page="fixture/${section}"]`).waitFor()
  return panel
}

async function launch(page: Page, url: string, first: boolean) {
  await page.goto(url)
  await verifyBoot(page)
  if (first) {
    const next = page.getByRole('button', { name: 'Continue', exact: true })
    await next.waitFor()
    await page.getByText('About OpenAtelier 2.0', { exact: true }).waitFor()
    expect(await page.getByText('Preview Notice', { exact: true }).count()).toBe(0)
    await next.click()
    await next.waitFor({ state: 'hidden' })
  }
}

/**
 * What the window only writes to its console. The last three are errors: one thrown to a subscriber (`notifySubscribers`), after
 * which the window goes on without what it was told, one that took what was drawn at a place away, and one a place kept to itself.
 */
const SWALLOWED =
  /web boot: warning:|did not activate|is not declared|layout compat:|subscriber failed:|slot entry crashed in|could not be drawn:/u

/**
 * Make a test window fail its test on a page error, an error only its console tells, a boot warning
 * or a request off this machine, which it blocks.
 * @param page - the window, before it loads the canvas.
 * @returns letting through the errors a test brings about on purpose, matched by a pattern.
 */
async function watchWindow(page: Page): Promise<(expected: RegExp) => void> {
  page.setDefaultTimeout(8000)
  const errors: string[] = []
  const expected: RegExp[] = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', (line) => {
    if (SWALLOWED.test(line.text())) errors.push(line.text())
  })
  await page.route('**/*', async (route) => {
    if (new URL(route.request().url()).hostname === '127.0.0.1') return route.continue()
    errors.push('Unexpected browser request to ' + new URL(route.request().url()).hostname)
    await route.abort()
  })
  onTestFinished(() => {
    expect(errors.filter(error => !expected.some(pattern => pattern.test(error)))).toEqual([])
  })
  return (pattern) => { expected.push(pattern) }
}

/** One of the eight places the bar editor has, or off the bars. */
export type BarPlace = `${'top' | 'left' | 'right' | 'bottom'}.${'start' | 'end'}` | 'off'

/**
 * Open 「画布设计…」 the way the user does, from the top row's empty space.
 * @param page - the window.
 * @returns the page of the settings, on the canvas shown.
 */
export async function openCanvasDesign(page: Page): Promise<Locator> {
  const top = await page.locator('[data-oa-bar="top"]').boundingBox()
  if (top === null) throw new Error('The top row is not drawn')
  // Right of the canvas button: the row's own empty space.
  await page.mouse.click(top.x + 260, 20, { button: 'right' })
  await page.getByRole('menuitem', { name: 'Canvas design…' }).click()
  const design = page.locator('[data-oa-settings-page="canvases"]')
  await design.locator('[data-oa-bar-editor]').waitFor()
  await page.getByRole('menu').waitFor({ state: 'detached' })
  await page.locator('[data-shortcut-modal=settings]')
    .evaluate(panel => Promise.all(panel.getAnimations().map(animation => animation.finished)))
  return design
}

/**
 * Put bar buttons where a test needs them on the canvas shown, the way the user does: the icon picked in the list, then
 * its place, each last there; then Esc.
 * @param page - the window.
 * @param places - each button's name with where it goes, in order.
 */
export async function placeBarButtons(page: Page, places: readonly (readonly [string, BarPlace])[]): Promise<void> {
  const design = await openCanvasDesign(page)
  for (const [name, place] of places) {
    const listed = design.locator('[data-group] [data-button]').filter({ has: page.getByText(name, { exact: true }) })
    if (place === 'off') {
      await listed.press('Delete')
      continue
    }
    const [edge, segment] = place.split('.')
    await listed.press('Enter')
    await design.locator(`[data-edge="${edge ?? ''}"][data-segment="${segment ?? ''}"] [data-target]`).press('Enter')
  }
  await page.keyboard.press('Escape')
  // Gone, not only on its way out: until then it still takes the presses on the top row.
  await page.locator('[role=dialog][aria-label=Settings]').waitFor({ state: 'detached' })
}

/**
 * The Sessions button, put on the top bar first when it is on none: it is off the bars by default (S11 1.1).
 * @param page - the window.
 * @returns the button.
 */
export async function sessionsButton(page: Page): Promise<Locator> {
  const button = page.locator('[data-oa-sessions-button]')
  if (await button.count() === 0) await placeBarButtons(page, [['Sessions', 'top.start']])
  return button
}

/** How another window looks: its language (the browser's) and its device pixel ratio, for shots laid beside a draft. */
export interface WindowLook {
  readonly expectedError?: RegExp
  readonly locale?: string
  readonly deviceScaleFactor?: number
}

/**
 * Another window on the canvas a test opened, the way a second browser tab shows it: the same Host, its own size.
 * @param page - the test's first window.
 * @param viewport - the new window's size.
 * @param look - its language and pixel ratio; English at 1× without it.
 * @returns the new window, booted.
 */
export async function openAnotherWindow(
  page: Page, viewport: { readonly width: number; readonly height: number }, look: WindowLook = {},
): Promise<Page> {
  const browser = page.context().browser()
  if (browser === null) throw new Error('the first window has no browser')
  // Signed in as the first window is, the way a second tab of one browser is; a page made by browser.newPage takes no
  // second page, so the new window gets a context of its own with the same sign-in.
  const context = await browser.newContext({
    storageState: await page.context().storageState(), viewport, locale: look.locale ?? 'en-US', colorScheme: 'dark',
    ...look.deviceScaleFactor === undefined ? {} : { deviceScaleFactor: look.deviceScaleFactor },
  })
  onTestFinished(() => context.close())
  const other = await context.newPage()
  const allow = await watchWindow(other)
  if (look.expectedError) allow(look.expectedError)
  await launch(other, page.url(), false)
  return other
}

export async function openCanvas(
  agent: WindowAgent = 'fixed', colorScheme: 'dark' | 'light' = 'dark', plugins: readonly PluginRow[] = [],
  prepare: (sandbox: ReturnType<typeof isolatedEnvironment>) => readonly string[] = () => [],
) {
  const sandbox = isolatedEnvironment()
  endSandbox(sandbox)
  const overlays = prepare(sandbox)
  const options = { probe: overlay(sandbox.home, agent, plugins), overlays }
  let web = await startCanvasWeb(sandbox, options)
  onTestFinished(() => web.stop())
  const browser = await chromium.launch({ headless: true })
  onTestFinished(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1680, height: 1000 }, locale: 'en-US', colorScheme })
  const allowErrors = await watchWindow(page)
  await launch(page, web.url, true)
  const stopHost = () => web.stop()
  const startHost = async () => {
    web = await startCanvasWeb(sandbox, { ...options, port: new URL(web.url).port })
  }
  const again = async (end: () => Promise<void>) => {
    await page.goto('about:blank')
    await end()
    await startHost()
    await launch(page, web.url, false)
  }
  return {
    page, sandbox, stopHost, startHost, allowErrors,
    /** @param meanwhile - done while no Host runs. */
    restart: (meanwhile = () => {}) => again(async () => {
      await stopHost()
      meanwhile()
    }),
    /** As `restart`, with a Host that is killed instead of told to stop. */
    restartAfterCrash: (meanwhile = () => {}) => again(async () => {
      await web.crash()
      meanwhile()
    }),
  }
}

/**
 * How long a test waits for where a canvas was left to reach its record on the Host: the camera rests a second first,
 * then the write goes through the Host, which takes longer on a busy machine (T-L5f follow-up).
 */
export const VIEW_SAVED_TIMEOUT_MS = 8000
/** How long a focused input has to stay the same element before a test types into it. */
const INPUT_SETTLE_MS = 250
/** How long a sent message may take to leave the input before Enter is pressed again. */
const SEND_SETTLE_MS = 1000
/** How many times a message is sent before the test gives up. */
const SEND_ATTEMPTS = 4

/**
 * Wait until the focused input stays the same element. DSH builds a new session's input once more right after it takes
 * the focus (about 25 ms later); what is typed or marked in the first one is gone with it (T-L5f).
 * @param page - the page.
 */
async function settledInput(page: Page) {
  const input = page.locator(focus)
  await input.waitFor()
  await expect.poll(() => input.evaluate((element: HTMLElement) => {
    const isSeen = element.dataset.settleSeen === ''
    element.dataset.settleSeen = ''
    return isSeen
  }), { interval: INPUT_SETTLE_MS, timeout: 8000 }).toBe(true)
}

/**
 * Start a session by its key, ⌥⇧⌘N in a browser (画布交互规格第 6 节): the new session button is on no bar by default.
 * @param page - the page.
 */
export async function newChat(page: Page) {
  await page.keyboard.press('Meta+Alt+Shift+KeyN')
  await settledInput(page)
}

// The stage orders DOM nodes by UUID. Preserve the identity of A before creating B.
export async function addSecondCard(page: Page) {
  const id = await page.locator(cards).getAttribute('data-oa-card')
  if (!id) throw new Error('No source card')
  const first = page.locator('[data-oa-card="' + id + '"]')
  const second = page.locator('[data-oa-card]:not([data-oa-card="' + id + '"])')
  await page.keyboard.press('Meta+Alt+Shift+KeyN')
  await second.locator(focus).waitFor()
  await settledInput(page)
  return { first, second }
}

/**
 * Type a message into the focused input and send it. An Enter that reaches a session not ready yet is swallowed, so
 * the text stays in the input; Enter is pressed again until the input lets the message go (T-L5f).
 * @param page - the page.
 * @param text - the message.
 */
export async function say(page: Page, text: string) {
  await settledInput(page)
  await page.keyboard.insertText(text)
  await expect.poll(() => page.locator(focus).textContent()).toContain(text)
  const input = page.locator(focus)
  for (let attempt = 1; attempt <= SEND_ATTEMPTS; attempt += 1) {
    await page.keyboard.press('Enter')
    const isSent = await expect.poll(async () => (await input.textContent()) ?? '', { timeout: SEND_SETTLE_MS })
      .not.toContain(text).then(() => true, () => false)
    if (isSent) return
  }
  throw new Error(`the message "${text}" did not leave the input after ${String(SEND_ATTEMPTS)} presses of Enter`)
}

/**
 * Bring down the head of the maximized card with one tab, tucked away above the window (卡片实现规格 7): the pointer at
 * the window's top edge, until the head has slid all the way in.
 * @param page - the window.
 * @returns the head.
 */
export async function bringHeadDown(page: Page): Promise<Locator> {
  const head = page.locator('[data-oa-head-tucked] [data-oa-card-head]')
  const width = page.viewportSize()?.width ?? 0
  await page.mouse.move(width / 2, 2)
  await expect.poll(async () => Math.round((await head.boundingBox())?.y ?? Number.NaN)).toBe(0)
  return head
}

/** Start a card drag on its blank, clear of both tab and card controls. */
export async function headerPoint(card: Locator) {
  const box = await card.locator('[data-oa-head-blank]').boundingBox()
  if (!box) throw new Error('No card header')
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

/** The fields of a stored card or component these tests read. */
interface StoredRecord {
  readonly id?: string
  readonly status?: string
  readonly x?: number
  readonly view?: { readonly camera: unknown; readonly focusCardId?: string }
  readonly extent?: { readonly mode: string }
  readonly selected?: string
  readonly y?: number
  readonly w?: number
  readonly h?: number
  readonly z?: number
  readonly order?: number
}

/** A stored document, or undefined once the Host has deleted it. */
function storedDocument(path: string): { record?: StoredRecord } | undefined {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as { record?: StoredRecord }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

/**
 * A card or component record as the Host stored it under a sandbox home, read straight from its document. The Host goes
 * on writing meanwhile: a document it deletes between the listing and the reading is not there.
 */
export function storedRecord(home: string, id: string): StoredRecord | undefined {
  const documents = readdirSync(home, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name.endsWith('.json') && entry.parentPath.includes('openatelier_canvas'))
    .map(entry => storedDocument(join(entry.parentPath, entry.name)))
  return documents.find(document => document?.record?.id === id)?.record
}

/** Give a blank conversation another directory, in the window's own file picker. */
export async function chooseFolder(page: Page, directory: string, card: Locator = page.locator(cards)) {
  await card.locator('[data-oa-composer] button[title="Directory"]').click()
  await page.getByRole('menuitem', { name: 'Choose another directory on this computer…' }).click()
  await chooseByPath(page, directory)
}

/**
 * Keep the Host's answer to the next write of a tab's state, which a tab changing its conversation waits for.
 * @param page - the window.
 * @returns whether that write is waiting, and what lets its answer through.
 */
export async function holdStateWrite(page: Page) {
  const answer = Promise.withResolvers<undefined>()
  let isHeld = false
  await page.route('**/api/canvasStore/write', async (route) => {
    if (isHeld || !route.request().postData()?.includes('"component-state"')) return route.fallback()
    const response = await route.fetch()
    isHeld = true
    await answer.promise
    await route.fulfill({ response })
  })
  return { isHeld: () => isHeld, release: () => { answer.resolve(undefined) } }
}

/**
 * A new conversation whose directory was just picked, with the pick not taken hold yet: its input is still the one of
 * the conversation before, and another takes its place on release.
 * @param card - the card, when there are several.
 */
export async function pickHeld(page: Page, home: string, card: Locator = page.locator(cards), hold = holdStateWrite) {
  const directory = join(home, 'Picked folder')
  mkdirSync(directory)
  const { isHeld, release } = await hold(page)
  await chooseFolder(page, directory, card)
  await expect.poll(isHeld).toBe(true)
  const input = card.locator(editor)
  await input.evaluate((element: HTMLElement) => { element.dataset.beforePick = '' })
  const isReplaced = () => input.evaluate((element: HTMLElement) => element.dataset.beforePick === undefined)
  return { input, isReplaced, release }
}

/**
 * Give the window the desktop application's way to the path of a dropped file, which a browser does not tell. A file from
 * the system still goes along as a copy; only what is dragged from a tree of the window is referred to.
 * @param page - the window.
 */
export async function givePaths(page: Page) {
  await page.evaluate(() => {
    Object.defineProperty(window, '__DSH_HOST_PATHS__', { value: { pathFor: (file: File) => `/dropped/${file.name}` }, configurable: true })
  })
}

/**
 * The control that takes a file out of a message again, there while a copy of the file goes with it.
 * @param card - the conversation's card.
 * @param name - the file's name.
 * @returns the control.
 */
export function attachedFile(card: Locator, name: string): Locator {
  return card.getByRole('button', { name: `Remove file ${name}`, exact: true })
}

/** The files an input refers to where they are, without a copy. */
export const referredFiles = `${editor} [data-composer-chip="reference"]`

/** The directory of a conversation in no project, by its last name. */
export const NO_PROJECT_FOLDER = 'default-workspace'

/** The first messages of the conversations the window starts from now on, each with the last name of the directory it starts in. */
export function promptsOf(page: Page) {
  const prompts: { folder: string; text: string }[] = []
  let folder = ''
  page.on('request', (request) => {
    if (request.url().endsWith('/api/oaConversation/create')) {
      const { payload } = request.postDataJSON() as { payload: { args: { input: { cwd: string } } } }
      folder = basename(payload.args.input.cwd)
    }
    if (request.url().endsWith('/api/oaConversation/send')) {
      const { payload } = request.postDataJSON() as { payload: { args: { input: { prompt: { text?: string }[] } } } }
      prompts.push({ folder, text: payload.args.input.prompt.map(({ text = '' }) => text).join('') })
    }
  })
  return prompts
}

/** The Session of the tab made last. */
export const sessionShown = async (page: Page) => (await page.evaluate(() => window.__OA_PROBE__.sessions())).at(-1)?.[1]
