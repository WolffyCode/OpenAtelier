import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  requestedPluginFile,
  servePluginFile,
  type ServedPluginVersion,
} from './plugin-files-route.ts';

const ID = 'tester.中 文+插件';
const VERSION = '1.0.0-beta+abc';
const GENERATION = 3;

let root: string;
let versionDirectory: string;
let server: Server;
let base: string;

function writeFile(path: string, content: string): void {
  const target = join(versionDirectory, ...path.split('/'));
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content);
}

function lookup(id: string, version: string, generation: number): ServedPluginVersion | undefined {
  const isRegistered = id === ID && version === VERSION && generation === GENERATION;
  if (!isRegistered) {
    return undefined;
  }
  return {
    directory: versionDirectory,
    files: new Set(['page.js', 'page.css', 'chunks/page-a.js', 'assets/图 标.svg', 'gone.js']),
  };
}

/** 路由地址（不带源）：各段照页面的拼法编码。 */
function routeOf(file: string, options: { version?: string; mark?: string } = {}): string {
  const id = encodeURIComponent(ID);
  const version = encodeURIComponent(options.version ?? VERSION);
  const mark = options.mark ?? `~${String(GENERATION)}`;
  return `/plugins/${id}/${version}/${mark}/${file}`;
}

function urlOf(file: string, options: { version?: string; mark?: string } = {}): string {
  return `${base}${routeOf(file, options)}`;
}

function escapingLookup(): ServedPluginVersion {
  return { directory: versionDirectory, files: new Set(['../outside.js']) };
}

function portOf(address: AddressInfo | string | null): number {
  if (address === null || typeof address === 'string') {
    throw new Error('测试服务没有监听 TCP 端口');
  }
  return address.port;
}

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), '插件 路由-'));
  versionDirectory = join(root, '版本 目录');
  writeFile('page.js', 'export const page = 1;\n');
  writeFile('page.css', '.a{}');
  writeFile('chunks/page-a.js', 'export const chunk = 1;\n');
  writeFile('assets/图 标.svg', '<svg/>');
  writeFile('not-listed.js', 'secret');
  writeFileSync(join(root, 'outside.js'), 'outside');
  server = createServer((request, response) => {
    void servePluginFile(request, response, lookup).then((isHandled) => {
      if (!isHandled) {
        response.writeHead(418).end();
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${String(portOf(server.address()))}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  rmSync(root, { recursive: true, force: true });
});

describe('/plugins/ 路由（需求 0242）', () => {
  test('登记过的文件：id、版本带中文、空格、+ 都取得到，按扩展名回类型，不回跨源头', async () => {
    const response = await fetch(urlOf('page.js'));
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
    expect(response.headers.get('access-control-allow-origin')).toBeNull();
    expect(await response.text()).toBe('export const page = 1;\n');
    const css = await fetch(urlOf('page.css'));
    expect(css.headers.get('content-type')).toBe('text/css; charset=utf-8');
  });

  test('子目录里的文件、文件名带中文和空格的', async () => {
    expect(await (await fetch(urlOf('chunks/page-a.js'))).text()).toContain('chunk');
    const icon = await fetch(urlOf(`assets/${encodeURIComponent('图 标.svg')}`));
    expect(icon.status).toBe(200);
    expect(icon.headers.get('content-type')).toBe('image/svg+xml');
  });

  test('HEAD 只回头；别的方法 405', async () => {
    const head = await fetch(urlOf('page.js'), { method: 'HEAD' });
    expect(head.status).toBe(200);
    expect(await head.text()).toBe('');
    expect((await fetch(urlOf('page.js'), { method: 'POST' })).status).toBe(405);
  });

  test.each([
    ['不在 files 表里（盘上有）', routeOf('not-listed.js')],
    ['登记了、盘上没有', routeOf('gone.js')],
    ['没登记的版本', routeOf('page.js', { version: '9.9.9' })],
    ['代数对不上', routeOf('page.js', { mark: '~4' })],
    ['代数不是 ~ 加整数', routeOf('page.js', { mark: '3' })],
    ['代数前面带 0', routeOf('page.js', { mark: '~03' })],
    ['编码过的 ..', routeOf('%2E%2E/outside.js')],
    ['编码过的分隔符', routeOf('chunks%2Fpage-a.js')],
    ['坏的百分号编码', routeOf('%E0%A4.js')],
    ['少了文件那段', `/plugins/${encodeURIComponent(ID)}/${VERSION}/~3`],
  ])('取不到，回 404：%s', async (_label, route) => {
    expect((await fetch(`${base}${route}`)).status).toBe(404);
  });

  test('不是 /plugins/ 开头的路径不碰，交回调用方', async () => {
    expect((await fetch(`${base}/plugin/x`)).status).toBe(418);
    expect((await fetch(`${base}/ws`)).status).toBe(418);
  });

  test('认路径的纯函数：没编码的 .. 段也拼不出版本目录外的路径', () => {
    expect(
      requestedPluginFile(`/plugins/${encodeURIComponent(ID)}/v/~0/../outside.js`, escapingLookup),
    ).toBeUndefined();
  });
});
