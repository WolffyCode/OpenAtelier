/** What the fields of a new host accept. */
import { expect, it } from 'vitest'
import { EMPTY_FORM, findProblem, splitAddress, type HostForm, type RouteKind } from '../src/client/add-host-form.ts'

const problem = (kind: RouteKind, form: Partial<HostForm>) => findProblem(kind, { ...EMPTY_FORM, ...form })?.words

it('asks for a host and a port in range', () => {
  expect(problem('direct', { port: '7100' })).toBe('problem.host')
  for (const port of ['', '0', '65536', '7a', '-1', '1.5']) expect(problem('direct', { host: 'mini.local', port })).toBe('problem.port')
  for (const port of ['1', '65535', ' 7100 ']) expect(problem('direct', { host: 'mini.local', port })).toBeUndefined()
})

it('asks for one word that ssh takes for a host, and for a link with an offer', () => {
  expect(problem('ssh', { target: ' ' })).toBe('problem.target')
  for (const target of ['a b', '-oProxyCommand=x']) expect(problem('ssh', { target })).toBe('problem.target.form')
  for (const target of ['me@10.0.0.7', 'office']) expect(problem('ssh', { target })).toBeUndefined()
  expect(problem('relay', {})).toBe('problem.link')
  for (const link of ['https://example.com', 'https://example.com/#offer=']) expect(problem('relay', { link })).toBe('problem.link.form')
  expect(problem('relay', { link: 'https://example.com/#offer=eyJ2IjoxfQ' })).toBeUndefined()
})

it('takes a whole address apart, and leaves a host alone as it is', () => {
  expect(splitAddress('192.168.1.20:7100')).toEqual({ host: '192.168.1.20', port: '7100', isSecure: false })
  expect(splitAddress(' https://mini.local:443/ ')).toEqual({ host: 'mini.local', port: '443', isSecure: true })
  expect(splitAddress('tcp://[::1]:7100?ssl=true&password=a%20b')).toEqual({ host: '[::1]', port: '7100', isSecure: true, password: 'a b' })
  expect(splitAddress('mini.local')).toBeUndefined()
  expect(splitAddress('two words:1')).toBeUndefined()
})
