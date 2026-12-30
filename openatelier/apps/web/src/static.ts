/** The gateway has already checked the loopback Host, Origin and HTTP method. */
import { readdirSync, readFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { chunks, fonts } from './assets.ts'

const document = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>OpenAtelier</title>
<script type="module" src="/chat.js"></script>
</head>
<body marginwidth="0" marginheight="0"></body>
</html>`

/** @returns An exact route table loaded before any private process starts. */
export function staticFiles(build?: string) {
  const html = build ? document.replace('<head>', '<head><meta name="oa-build" content="' + build + '">') : document
  const routes = new Map<string, { type: string; body: Buffer }>()
  routes.set('/', { type: 'text/html; charset=utf-8', body: Buffer.from(html) })
  function add(path: string, type: string) {
    const body = readFileSync(new URL('../lib/public' + path, import.meta.url))
    routes.set(path, { type, body })
  }
  add('/chat.js', 'text/javascript; charset=utf-8')
  for (const name of readdirSync(new URL('../lib/public/' + chunks, import.meta.url))) {
    add('/' + chunks + name, 'text/javascript; charset=utf-8')
  }
  for (const name of fonts) add('/fonts/' + name, name.endsWith('.woff2') ? 'font/woff2' : 'text/plain; charset=utf-8')

  return (req: IncomingMessage, res: ServerResponse, hostGrant?: string) => {
    const path = req.url?.split('?', 1)[0]
    const entry = path && routes.get(path)
    if (!entry) {
      res.writeHead(404).end()
      return
    }
    const policy = [
      "default-src 'none'", "script-src 'self'", "style-src 'self'", "font-src 'self'", "img-src 'self'",
      "frame-ancestors 'none'", "base-uri 'none'", "form-action 'none'",
      "connect-src 'self' ws://127.0.0.1:" + req.socket.localPort,
    ]
    res.setHeader('Content-Security-Policy', policy.join('; '))
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
    const body = hostGrant && path === '/'
      ? Buffer.from(html.replace('<head>', '<head><meta name="oa-host" content="' + hostGrant + '">'))
      : entry.body
    res.writeHead(200, { 'Content-Type': entry.type, 'Content-Length': body.length })
    res.end(req.method === 'HEAD' ? undefined : body)
  }
}
