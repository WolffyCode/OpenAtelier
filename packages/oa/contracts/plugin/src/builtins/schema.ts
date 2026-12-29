import type { ApiDeclaration, Schema } from '../types.ts'

export const text: Schema = { type:'string' }
export const nullable: Schema = { type:'string',nullable:true }
export const flag: Schema = { type:'boolean' }
export const integer: Schema = { type:'integer' }
export const array = (items: Schema): Schema => ({ type:'array',items })
export const object = (properties: Record<string,Schema>, required = Object.keys(properties)): Schema => ({ type:'object',properties,required })
export const manage = 'oa:plugins.manage'
export const none = object({})
export function command(id:string, summary:string, path:string[], input:Schema, output:Schema, permission = manage): ApiDeclaration {
  return { id, type: 'call', summary, command:path, input, output, permission }
}
