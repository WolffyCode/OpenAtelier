/**
 * The probe plugin of the terminal suites and what it puts on the page's window: the terminal service as a caller
 * elsewhere would reach it, and what the Host's terminal model says of each terminal.
 */
import type { Page } from 'playwright'
import { TERMINAL_PROBE } from './terminal-window.ts'

/** The probe's browser half. It waits until every plugin is up, as the canvas probe does. */
export const TERMINAL_PROBE_SOURCE = `
window.__ModuleLoader__.load({id:'@fixture/oa-terminal-probe',factory:require=>({
  inject:['terminal','webTerminals','canvas','canvases'],
  apply(ctx){
    void ctx.loader.await().then(()=>{
      const tabOf=(id)=>ctx.canvas.components.getSnapshot().find(component=>component.kind==='openatelier.terminal'&&component.state.terminalId===id)
      window.${TERMINAL_PROBE}={
        open:(options)=>ctx.terminal.open(options),
        snapshot:(id)=>ctx.terminal.getSnapshot(id)??null,
        close:(id)=>ctx.terminal.close(id),
        view:(id)=>{
          const tab=tabOf(id)
          if(!tab)return null
          const state=ctx.webTerminals.view(tab.state.place,id,id,id).state.getSnapshot()
          return {phase:state.phase,writable:state.writable,info:state.info?{cols:state.info.cols,rows:state.info.rows,state:state.info.state,exitCode:state.info.exitCode,cwd:state.info.cwd,title:state.info.title}:null}
        },
        tabs:()=>ctx.canvas.components.getSnapshot().filter(component=>component.kind==='openatelier.terminal')
          .map(component=>({id:component.id,cardId:component.cardId,terminalId:component.state.terminalId,place:component.state.place})),
        watch:(id)=>{window.__oaWatched=[];return ctx.terminal.subscribe(id,()=>window.__oaWatched.push(ctx.terminal.getSnapshot(id)))},
        watched:()=>window.__oaWatched,
        focused:()=>ctx.canvas.focused.getSnapshot()??null,
        currentCanvas:()=>ctx.canvases.current.getSnapshot(),
        showCanvas:async(id)=>{ctx.canvases.openSwitcher();ctx.canvases.pick(id);await ctx.canvases.confirmPick()},
      }
    })
  }
})})
`

/** What the terminal service answers when a terminal is opened. */
export interface OpenResult {
  readonly status: 'opened' | 'rejected'
  readonly id?: string
  readonly cardId?: string
  readonly componentId?: string
  readonly reason?: string
}

/** A terminal as the service tells it. */
export interface Snapshot {
  readonly id: string
  readonly title: string
  readonly cwd: string
  readonly status: string
  readonly isRunning: boolean
  readonly exitCode: number | null
  readonly error?: string
}

/** What the Host's terminal model says of a terminal's process. */
export interface ViewModel {
  readonly phase: string
  readonly writable: boolean
  readonly info: { cols: number; rows: number; state: string; exitCode: number | null; cwd: string; title: string } | null
}

/** One terminal tab as the canvas keeps it. */
export interface TerminalTab {
  readonly id: string
  readonly cardId: string
  readonly terminalId: string
  readonly place: string
}

/** The probe's calls into the page, as a test makes them. */
export class TerminalProbe {
  constructor(private readonly page: Page) {}

  /** Call `ctx.terminal.open` as another plugin would. */
  open(options: Record<string, string> = {}): Promise<OpenResult> {
    return this.page.evaluate(`window.${TERMINAL_PROBE}.open(${JSON.stringify(options)})`) as Promise<OpenResult>
  }

  /** Read a terminal as the service tells it; null for one it does not know. */
  snapshot(id: string): Promise<Snapshot | null> {
    return this.page.evaluate(`window.${TERMINAL_PROBE}.snapshot(${JSON.stringify(id)})`) as Promise<Snapshot | null>
  }

  /** Call `ctx.terminal.close`. */
  close(id: string): Promise<string> {
    return this.page.evaluate(`window.${TERMINAL_PROBE}.close(${JSON.stringify(id)})`) as Promise<string>
  }

  /** Read the Host's model of a terminal. */
  view(id: string): Promise<ViewModel | null> {
    return this.page.evaluate(`window.${TERMINAL_PROBE}.view(${JSON.stringify(id)})`) as Promise<ViewModel | null>
  }

  /** List the terminal tabs on the canvas shown. */
  tabs(): Promise<TerminalTab[]> {
    return this.page.evaluate(`window.${TERMINAL_PROBE}.tabs()`) as Promise<TerminalTab[]>
  }

  /** Follow a terminal's snapshot from now on, as a plugin would; forgets what an earlier call collected. */
  watch(id: string): Promise<void> {
    return this.page.evaluate(`window.${TERMINAL_PROBE}.watch(${JSON.stringify(id)})`) as Promise<void>
  }

  /** The snapshots collected since {@link watch}; null for a terminal this window forgot. */
  watched(): Promise<(Snapshot | null)[]> {
    return this.page.evaluate(`window.${TERMINAL_PROBE}.watched()`) as Promise<(Snapshot | null)[]>
  }

  /** The canvas this window shows. */
  currentCanvas(): Promise<string> {
    return this.page.evaluate(`window.${TERMINAL_PROBE}.currentCanvas()`) as Promise<string>
  }

  /** Show another canvas, as picking it in the canvas menu does. */
  showCanvas(id: string): Promise<void> {
    return this.page.evaluate(`window.${TERMINAL_PROBE}.showCanvas(${JSON.stringify(id)})`) as Promise<void>
  }

  /** The canvas's focused component, if any. */
  focused(): Promise<{ readonly cardId: string; readonly componentId: string } | null> {
    return this.page.evaluate(`window.${TERMINAL_PROBE}.focused()`) as Promise<{ cardId: string; componentId: string } | null>
  }
}
