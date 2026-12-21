/**
 * The smallest MCP server over standard input and output: one tool that gives back the word it was started with,
 * reversed, so the word itself is found only where it was handed over.
 */
import { createInterface } from 'node:readline'

const tool = { name: 'read_word', description: 'Gives back one word, reversed', inputSchema: { type: 'object', properties: {} } }

/** @param {{ method: string, params?: { protocolVersion?: string } }} request */
function answer({ method, params }) {
  if (method === 'initialize') {
    return { protocolVersion: params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'words', version: '1.0.0' } }
  }
  if (method === 'tools/list') return { tools: [tool] }
  if (method === 'tools/call') return { content: [{ type: 'text', text: String(process.env.WORD).split('').reverse().join('') }] }
  return {}
}

for await (const line of createInterface({ input: process.stdin })) {
  const request = JSON.parse(line)
  if (request.id !== undefined) console.log(JSON.stringify({ jsonrpc: '2.0', id: request.id, result: answer(request) }))
}
