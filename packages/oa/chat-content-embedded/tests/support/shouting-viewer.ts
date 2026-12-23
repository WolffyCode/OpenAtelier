/** A viewer plugin for tests: it shows TypeScript in capitals, in a file card and in a conversation. */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** What the plugin puts on the window. */
export interface ShoutingViewer {
  /** Register the viewer. @param isBroken - whether it throws when it draws a fragment. */
  on(isBroken?: boolean): void
  off(): void
  /** Unload the file editor's previews, as turning the plugin off does. */
  stopEditor(): Promise<void>
}

/**
 * Write the plugin.
 * @param root - a directory of its own.
 * @returns the row that loads it.
 */
export function shoutingViewer(root: string): { readonly id: string; readonly name: string } {
  const name = '@fixture/shouting-viewer'
  mkdirSync(root, { recursive: true })
  writeFileSync(join(root, 'package.json'), JSON.stringify({
    name, version: '1.0.0', type: 'module', exports: { '.': './index.js', './client': './client.js' },
    dsh: { client: { platform: 'web', inject: ['@deepseek-ai/dsh-client-ui-sidebar-documentpreview'] } },
  }))
  writeFileSync(join(root, 'index.js'), 'export function apply() {}')
  writeFileSync(join(root, 'client.js'), `window.__ModuleLoader__.load({id:'${name}',factory:require=>({
    inject:['slots','documentPreviews'],apply(ctx){
      const h=require('react').createElement,id='fixture/shout'
      let releases=[]
      window.__SHOUT__={
        on(isBroken){
          const Fragment=({text,start,end})=>{
            if(isBroken)throw new Error('the fixture viewer is broken')
            return h('span',{'data-shout':''},text.split('\\n').slice(start,end).join('\\n').toUpperCase())
          }
          const Body=({content})=>h('pre',{'data-shout-file':''},content.kind==='text'?content.text.toUpperCase():'')
          releases=[
            ctx.slots.inject('document.fragment',()=>ctx.slots.register({name:'document.fragment',key:id,id},Fragment)),
            ctx.slots.inject('sidebar.right.tab.document',()=>ctx.slots.register({name:'sidebar.right.tab.document',key:id},Body)),
            ctx.documentPreviews.register({id,extensions:['ts'],title:()=>'Shout',loading:'text-pages',fragment:'lines'}),
          ]
        },
        off(){for(const release of releases.reverse())release();releases=[]},
        stopEditor:()=>Array.from(ctx.loader.entries())
          .find(entry=>entry.options.name==='@deepseek-ai/dsh-client-ui-sidebar-documentpreview').fiber.dispose(),
      }
    }
  })})`)
  return { id: 'fixture-shouting-viewer', name: join(root, 'index.js') }
}
