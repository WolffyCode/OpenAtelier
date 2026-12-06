// 文件服务的契约测试和性能基准共用：握过手的连接按方法名发 fs 的请求，在临时目录里摆一批文件。
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { HostFrame, Result, z } from '@openatelier/sdk';
import { connectProtocolClient, frameOf, type ProtocolClient } from '@openatelier/testkit/node';
import type { ExampleHost } from './example-hosts.ts';

/** `fs.watchDir` 订阅收到的帧。 */
type WatchFrame = Extract<HostFrame, { t: 'sub.event' | 'sub.closed' | 'sub.reset' }>;

/** 一条握过手的连接。 */
export interface FsConnection {
  readonly client: ProtocolClient;
  /** 新的请求、订阅编号，同一条连接里不重复。 */
  nextId(): string;
  /** 发 `fs.<method>`，等它的回复。 */
  request(method: string, input: unknown): Promise<Result>;
  /** 订阅 `fs.watchDir`，等到 `sub.open`；返回订阅编号和取下一条推送的函数。 */
  watch(path: string): Promise<{ readonly id: string; next(): Promise<WatchFrame> }>;
}

// 一次建这么多个文件：再多会撞到能同时打开的文件数上限
const FILL_BATCH = 500;

/**
 * 连上 `host` 并握手。
 * @throws 握手被拒时
 */
export async function connectFs(host: ExampleHost): Promise<FsConnection> {
  const client = await connectProtocolClient(host.url);
  const welcome = await client.hello(host.credential);
  if (welcome.t !== 'welcome') {
    throw new Error(`握手被拒：${welcome.reason}`);
  }
  let sequence = 0;
  const nextId = (): string => {
    sequence += 1;
    return `fs-${sequence}`;
  };
  return {
    client,
    nextId,
    async request(method, input) {
      const id = nextId();
      client.send({ t: 'req', id, method: `fs.${method}`, input });
      return (await client.next(frameOf('res', id))).result;
    },
    async watch(path) {
      const id = nextId();
      client.send({ t: 'sub', id, topic: 'fs.watchDir', args: { path } });
      await client.next(frameOf('sub.open', id));
      const isThisWatch = (frame: HostFrame): frame is WatchFrame =>
        frame.t.startsWith('sub.') && 'id' in frame && frame.id === id;
      return { id, next: () => client.next(isThisWatch) };
    },
  };
}

/**
 * 成功的结果按 `schema` 解出来。
 * @throws 调用失败、或者出参不合 `schema` 时
 */
export function outputOf<Schema extends z.ZodType>(
  result: Result,
  schema: Schema,
): z.output<Schema> {
  if (!result.ok) {
    throw new Error(`调用失败：${JSON.stringify(result.error)}`);
  }
  return schema.parse(result.output);
}

/** 失败的错误码；成功时为 `undefined`。 */
export function errorCodeOf(result: Result): string | undefined {
  return result.ok ? undefined : result.error.code;
}

/** 在 `directory` 里建 `count` 个空文件，叫 `file-0.txt`、`file-1.txt`……；目录没有就建。 */
export async function fillDirectory(directory: string, count: number): Promise<void> {
  await mkdir(directory, { recursive: true });
  const names = Array.from({ length: count }, (_, index) => `file-${index}.txt`);
  for (let start = 0; start < names.length; start += FILL_BATCH) {
    await Promise.all(
      names.slice(start, start + FILL_BATCH).map((name) => writeFile(join(directory, name), '')),
    );
  }
}
