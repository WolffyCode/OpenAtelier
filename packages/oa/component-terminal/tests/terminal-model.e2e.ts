/**
 * The terminal backend's browser model is part of the OpenAtelier composition: the right-sidebar terminal plugin is
 * disabled, the model it uses is not. Read through a probe plugin, as nothing of the interface shows it.
 */
import { expect, it } from 'vitest'
import { openTerminalWindow, TERMINAL_PROBE } from './support/terminal-window.ts'

const probe = `
window.__ModuleLoader__.load({id:'@fixture/oa-terminal-probe',factory:require=>({
  inject:[],
  apply(ctx){
    void ctx.loader.await().then(()=>{
      const entries=Object.fromEntries(Array.from(ctx.loader.entries(),entry=>[entry.options.name,entry.fiber?.state]))
      const model=ctx.get('webTerminals')
      window.${TERMINAL_PROBE}={
        entries,
        model:model===undefined?null:Object.getOwnPropertyNames(Object.getPrototypeOf(model)).filter(name=>name!=='constructor'),
      }
    })
  }
})})
`

interface ModelProbe {
  readonly entries: Record<string, number | undefined>
  readonly model: readonly string[] | null
}

it('loads the terminal backend and its browser model in the OpenAtelier composition', async () => {
  const { page } = await openTerminalWindow(probe)
  const facts = await page.evaluate(`window.${TERMINAL_PROBE}`) as ModelProbe
  expect(facts.entries['@deepseek-ai/dsh-api-terminal-controller']).toBe(2)
  expect(facts.entries['@deepseek-ai/dsh-client-ui-sidebar-terminal']).toBeUndefined()
  expect(facts.model).toContain('view')
  expect(facts.model).toContain('retainTabs')
})
