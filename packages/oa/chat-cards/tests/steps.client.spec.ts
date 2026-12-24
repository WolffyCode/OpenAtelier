import { it, expect } from 'vitest'
import type {} from '../src/client/cards/steps/locales.ts'
import { readSteps } from '../src/client/cards/steps/Steps.tsx'
import { readPair } from '../src/client/cards/compare/Compare.tsx'
import { ChatCardRegistry } from '../src/client/model/registry.ts'

it('keeps the last revision of each distinct list and excludes incomplete updates', () => {
  const registry = new ChatCardRegistry()
  registry.register({ id:'steps',locale:'oaSteps',fromFence:{ language:'oa-steps',read:readSteps }, keyOf:s=>s.id, View:()=>null })
  const reader = registry.reader.getSnapshot()
  const source = (id: string) => JSON.stringify({ id, steps:[{ name:'compile', status:'done' }] })
  const list = reader.readFence('oa-steps', source('a'),false)
  if (!list || !('key' in list)) throw new Error('no list')
  const nodes = ['a','b','a'].map((id, seq) => ({
    seq, kind:'assistant' as const, time:seq, turn:seq, step:1,
    blocks:[{ kind:'text' as const, text:'```oa-steps\n'+source(id)+'\n```' }],
  }))
  expect(reader.history.lookup(nodes,0,list.key).isLatest).toBe(false)
  expect(reader.history.lookup(nodes,2,list.key).isLatest).toBe(true)
  expect(readSteps('{"id":"x","steps":[{"name":"bad"}]}',false)).toBeUndefined()
})

it('accepts only in-bounds marks and ignores assertions of equality', () => {
  const data = readPair(JSON.stringify({ before:'a',after:'b',equal:true,
    changes:[{ name:'bad',x:90,y:2,width:50,height:5 },{ name:'ok',x:0,y:0,width:10,height:20 }] }),false)
  expect(data).toMatchObject({ data:{ marks:[{ name:'ok' }] } })
  expect(readPair('{}',false)).toBeUndefined()
})
