// 文件服务的性能基准（需求 0031）：在进程内的 host 上经协议帧量 fs.list、fs.watchDir，时间从发请求算到收到回复，
// 事件循环的阻塞就是 host 自己的。要独占机器，不进 pnpm test 和任何门禁：pnpm test:perf 在机器空闲时跑，
// 量到的数记在每条用例的注解里（输出里看得到），抄进需求文档的验收记录。
import { readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { fsFoundItemSchema, fsPageSchema, fsWatchEventSchema, z } from '@openatelier/sdk';
import { fillDirectory } from '@openatelier/testkit/node';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { startExampleHostInProcess, type ExampleHost } from './testing/example-hosts.ts';
import { connectFs, outputOf, type FsConnection } from './testing/fs-connection.ts';

const FIRST_PAGE_P95_MS = 50;
const HUGE_FIRST_PAGE_MS = 300;
const EVENT_LOOP_BLOCK_MS = 50;
const PAGE_P95_MS = 50;
const WATCH_PUSH_P95_MS = 300;
// 需求 0076：10 万个文件建清单 ≤ 3 秒，每次查询 p95 ≤ 50 毫秒，清单占内存 ≤ 50 MB
const INDEX_BUILD_MS = 3000;
const FIND_P95_MS = 50;
const INDEX_MEMORY_MB = 50;
const INDEX_FOLDERS = 100;
const FILES_PER_INDEX_FOLDER = 1000;
const FIND_QUERIES = [
  'file-12',
  'f999',
  'zzz',
  'folder-4 9',
  'le-5',
  'fi 77',
  'txt',
  'r-08/file-1',
];
const FIND_ROUNDS = 5;
// 需求 0121：开监听 500 毫秒后在旁边从头建一份清单换上，这期间的查询照用旧的、不等它。量建好以后 1.5 秒（盖住对账和
// 它建完）里连着查的最慢一次；30 万项是清单的上限，299 个文件夹各 1000 个文件，加上文件夹本身刚好不超
// 最慢一次的上限：0076 单次查询 p95 门槛（50 毫秒）的 3 倍，留给机器忙时的抖动（负载 8～17 时实测最慢 17～71 毫秒）；
// 对账要是挡查询（整份重建期间查询等它），10 万项上这一次就要 200 毫秒以上
const AFTER_BUILD_WINDOW_MS = 1500;
const AFTER_BUILD_SLOWEST_MS = 150;
// 30 万项的首次结果不超过「同一棵树直接递归列一遍」的这么多倍。实测 30 万项：机器较空时不对账 0.46～0.52 倍、现在的做法
// （首份建好再开建对账那份）0.37～0.48 倍、对账挡着首份的写法（第一批）0.85～1.1 倍；加 8 个空转进程时不对账、现在的做法
// 0.47～0.54 倍。两边在同一个进程、同一块盘上量，机器忙闲一起变。10 万项的首份清单在对账（开监听 500 毫秒后）之前就建好了，
// 对账影响不到它的首次结果，倍数又随负载在 0.5～0.74 之间漂，不卡
const FIRST_RESULT_SCAN_RATIO = 0.75;
const SCAN_RUNS = 2;
const FULL_INDEX_FOLDERS = 299;
const BYTES_PER_MB = 1_048_576;
const FOLDER_NUMBER_WIDTH = 2;

const LARGE_DIRECTORY_SIZE = 10_000;
const HUGE_DIRECTORY_SIZE = 100_000;
const PAGED_DIRECTORY_SIZE = 5000;

const WARMUP_RUNS = 3;
const LARGE_RUNS = 40;
const HUGE_RUNS = 5;
const WATCH_RUNS = 20;
// 订阅后 host 过 500 毫秒再对一次账，量推送前先等它过去，量到的才只是这一次变化
const WATCH_SETTLE_MS = 800;
// 建、删十几万个文件在忙的机器上要几十秒
const SETUP_TIMEOUT_MS = 300_000;
const NANOSECONDS_PER_MS = 1e6;
const P50 = 0.5;
const P95 = 0.95;
const TENTHS = 10;
const ANNOTATION_TYPE = '实测';

function percentile(samples: readonly number[], fraction: number): number {
  const sorted = samples.toSorted((first, second) => first - second);
  const index = Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1);
  return sorted[index] ?? Number.NaN;
}

function rounded(milliseconds: number): number {
  return Math.round(milliseconds * TENTHS) / TENTHS;
}

function describeSamples(samples: readonly number[]): string {
  const p50 = rounded(percentile(samples, P50));
  const p95 = rounded(percentile(samples, P95));
  return `p50 ${p50} ms，p95 ${p95} ms，最慢 ${rounded(Math.max(...samples))} ms（${samples.length} 次）`;
}

function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function isUpsertOf(data: unknown, name: string): boolean {
  const event = fsWatchEventSchema.safeParse(data);
  return event.success && event.data.kind === 'upsert' && event.data.entry.name === name;
}

// 往目录里加一项再删掉：目录的修改时间变了，host 认为它变过、从头重读，量到的是没有缓存的第一页
async function touchDirectory(directory: string): Promise<void> {
  const marker = join(directory, '.touch');
  await writeFile(marker, '');
  await rm(marker);
}

let host: ExampleHost;
let fs: FsConnection;

beforeAll(async () => {
  host = await startExampleHostInProcess();
  fs = await connectFs(host);
});

// host 收尾时删掉临时主目录：前面几条摆了二十多万个文件，删一遍要十几秒，默认的 10 秒不够
afterAll(async () => {
  fs.client.close();
  await host.stop();
}, SETUP_TIMEOUT_MS);

/** 重读一次第一页，量用了多久、期间 host 的事件循环最长停了多久。 */
async function timedFirstPage(
  directory: string,
): Promise<{ readonly ms: number; readonly blockMs: number; readonly total: number | null }> {
  await touchDirectory(directory);
  const delay = monitorEventLoopDelay({ resolution: 1 });
  delay.enable();
  const start = performance.now();
  const result = await fs.request('list', { path: directory });
  const ms = performance.now() - start;
  delay.disable();
  const page = outputOf(result, fsPageSchema);
  return { ms, blockMs: delay.max / NANOSECONDS_PER_MS, total: page.total };
}

test(
  `1 万项目录的第一页 p95 ≤ ${FIRST_PAGE_P95_MS} 毫秒`,
  async ({ annotate }) => {
    const directory = join(host.userHome, 'large');
    await fillDirectory(directory, LARGE_DIRECTORY_SIZE);
    for (let run = 0; run < WARMUP_RUNS; run += 1) {
      await timedFirstPage(directory);
    }
    const samples: number[] = [];
    for (let run = 0; run < LARGE_RUNS; run += 1) {
      const measured = await timedFirstPage(directory);
      expect(measured.total).toBe(LARGE_DIRECTORY_SIZE);
      samples.push(measured.ms);
    }
    await annotate(`1 万项第一页：${describeSamples(samples)}`, ANNOTATION_TYPE);
    expect(percentile(samples, P95)).toBeLessThanOrEqual(FIRST_PAGE_P95_MS);
  },
  SETUP_TIMEOUT_MS,
);

test(
  `10 万项目录的第一页 ≤ ${HUGE_FIRST_PAGE_MS} 毫秒，期间事件循环单次阻塞 ≤ ${EVENT_LOOP_BLOCK_MS} 毫秒`,
  async ({ annotate }) => {
    const directory = join(host.userHome, 'huge');
    await fillDirectory(directory, HUGE_DIRECTORY_SIZE);
    await timedFirstPage(directory);
    const runs: { ms: number; blockMs: number }[] = [];
    for (let run = 0; run < HUGE_RUNS; run += 1) {
      const measured = await timedFirstPage(directory);
      expect(measured.total).toBe(HUGE_DIRECTORY_SIZE);
      runs.push(measured);
    }
    const described = runs.map((run) => `${rounded(run.ms)} ms（阻塞 ${rounded(run.blockMs)} ms）`);
    await annotate(`10 万项第一页：${described.join('、')}`, ANNOTATION_TYPE);
    expect(Math.max(...runs.map((run) => run.ms))).toBeLessThanOrEqual(HUGE_FIRST_PAGE_MS);
    expect(Math.max(...runs.map((run) => run.blockMs))).toBeLessThanOrEqual(EVENT_LOOP_BLOCK_MS);
  },
  SETUP_TIMEOUT_MS,
);

test(
  `5000 项的目录按默认页长翻完：每项一次，每页 p95 ≤ ${PAGE_P95_MS} 毫秒`,
  async ({ annotate }) => {
    const directory = join(host.userHome, 'paged');
    await fillDirectory(directory, PAGED_DIRECTORY_SIZE);
    await touchDirectory(directory);
    const pageTimes: number[] = [];
    const names = new Set<string>();
    let cursor: string | undefined;
    do {
      const start = performance.now();
      const page = outputOf(await fs.request('list', { path: directory, cursor }), fsPageSchema);
      pageTimes.push(performance.now() - start);
      page.entries.forEach((entry) => names.add(entry.name));
      cursor = page.nextCursor ?? undefined;
    } while (cursor !== undefined);
    const totalMs = rounded(pageTimes.reduce((sum, time) => sum + time, 0));
    await annotate(
      `5000 项翻完：共 ${totalMs} ms；每页 ${describeSamples(pageTimes)}`,
      ANNOTATION_TYPE,
    );
    expect(names.size).toBe(PAGED_DIRECTORY_SIZE);
    expect(percentile(pageTimes, P95)).toBeLessThanOrEqual(PAGE_P95_MS);
  },
  SETUP_TIMEOUT_MS,
);

test(`watchDir 推送变化 p95 ≤ ${WATCH_PUSH_P95_MS} 毫秒`, async ({ annotate }) => {
  const directory = join(host.userHome, 'watched');
  await fillDirectory(directory, 0);
  const watch = await fs.watch(directory);
  await sleep(WATCH_SETTLE_MS);
  const samples: number[] = [];
  for (let run = 0; run < WATCH_RUNS; run += 1) {
    const name = `new-${run}.txt`;
    const start = performance.now();
    await writeFile(join(directory, name), '');
    // 同一个文件系统可能连报两次（建、写），前一次的余波不算这一次
    let frame = await watch.next();
    while (frame.t === 'sub.event' && !isUpsertOf(frame.data, name)) {
      frame = await watch.next();
    }
    samples.push(performance.now() - start);
    expect(frame).toMatchObject({ t: 'sub.event', data: { kind: 'upsert', entry: { name } } });
  }
  fs.client.send({ t: 'unsub', id: watch.id });
  await annotate(`watchDir 推送：${describeSamples(samples)}`, ANNOTATION_TYPE);
  expect(percentile(samples, P95)).toBeLessThanOrEqual(WATCH_PUSH_P95_MS);
});

// 量清单占的内存要先把垃圾收掉：测试进程没开 --expose-gc，在这里临时打开
function collectGarbage(): void {
  setFlagsFromString('--expose_gc');
  const gc: unknown = runInNewContext('gc');
  if (typeof gc === 'function') {
    gc();
  }
}

const foundSchema = z.object({ items: z.array(fsFoundItemSchema), isTruncated: z.boolean() });

/** 建一棵给文件清单量的树：`folders` 个文件夹，各 1000 个文件。 */
async function fillIndexedTree(root: string, folders: number): Promise<void> {
  for (let folder = 0; folder < folders; folder += 1) {
    await fillDirectory(
      join(root, `folder-${String(folder).padStart(FOLDER_NUMBER_WIDTH, '0')}`),
      FILES_PER_INDEX_FOLDER,
    );
  }
}

test(
  `10 万个文件：建清单 ≤ ${INDEX_BUILD_MS} 毫秒，查询 p95 ≤ ${FIND_P95_MS} 毫秒，清单 ≤ ${INDEX_MEMORY_MB} MB（需求 0076）`,
  async ({ annotate }) => {
    const root = join(host.userHome, 'indexed');
    await fillIndexedTree(root, INDEX_FOLDERS);
    collectGarbage();
    const heapBefore = process.memoryUsage().heapUsed;
    const delay = monitorEventLoopDelay({ resolution: 1 });
    delay.enable();
    const buildStart = performance.now();
    outputOf(await fs.request('findFiles', { root, query: 'file-0' }), foundSchema);
    const buildMs = performance.now() - buildStart;
    delay.disable();
    collectGarbage();
    const memoryMb = (process.memoryUsage().heapUsed - heapBefore) / BYTES_PER_MB;
    const samples: number[] = [];
    for (let round = 0; round < FIND_ROUNDS; round += 1) {
      for (const query of FIND_QUERIES) {
        const start = performance.now();
        outputOf(await fs.request('findFiles', { root, query }), foundSchema);
        samples.push(performance.now() - start);
      }
    }
    await annotate(
      `建清单 ${rounded(buildMs)} ms（事件循环最长阻塞 ${rounded(delay.max / NANOSECONDS_PER_MS)} ms），` +
        `占内存约 ${rounded(memoryMb)} MB；查询：${describeSamples(samples)}`,
      ANNOTATION_TYPE,
    );
    expect(buildMs).toBeLessThanOrEqual(INDEX_BUILD_MS);
    expect(percentile(samples, P95)).toBeLessThanOrEqual(FIND_P95_MS);
    expect(memoryMb).toBeLessThanOrEqual(INDEX_MEMORY_MB);
  },
  SETUP_TIMEOUT_MS,
);

test.for([INDEX_FOLDERS, FULL_INDEX_FOLDERS])(
  `%i 个文件夹各 1000 个文件：建好以后头 ${AFTER_BUILD_WINDOW_MS} 毫秒（跨过开监听后的对账）连着查，最慢一次 ≤ ${AFTER_BUILD_SLOWEST_MS} 毫秒；30 万项的首次结果 ≤ 直接列一遍的 ${FIRST_RESULT_SCAN_RATIO} 倍（需求 0121）`,
  { timeout: SETUP_TIMEOUT_MS },
  async (folders, { annotate }) => {
    const root = join(host.userHome, `after-build-${String(folders)}`);
    // 几十万个文件留到最后由 host 收尾时一起删，会超过收尾的时限：量完就删掉这一棵
    try {
      await fillIndexedTree(root, folders);
      // 同一棵树直接列一遍要多久：首次结果跟它比，机器忙闲两边一起变。单列一遍上下差四成，列两遍取快的
      const scans: number[] = [];
      for (let scan = 0; scan < SCAN_RUNS; scan += 1) {
        const scanStart = performance.now();
        await readdir(root, { recursive: true });
        scans.push(performance.now() - scanStart);
      }
      const scanMs = Math.min(...scans);
      const buildStart = performance.now();
      outputOf(await fs.request('findFiles', { root, query: 'file-0' }), foundSchema);
      const builtAt = performance.now();
      const samples: number[] = [];
      let slowestAt = 0;
      let round = 0;
      while (performance.now() - builtAt < AFTER_BUILD_WINDOW_MS) {
        const query = FIND_QUERIES[round % FIND_QUERIES.length] ?? '';
        const start = performance.now();
        outputOf(await fs.request('findFiles', { root, query }), foundSchema);
        const took = performance.now() - start;
        if (took > Math.max(0, ...samples)) {
          slowestAt = start - builtAt;
        }
        samples.push(took);
        round += 1;
      }
      await annotate(
        `${String(folders)} 个文件夹各 1000 个文件：首次结果 ${rounded(builtAt - buildStart)} ms（直接列一遍 ${rounded(scanMs)} ms，${rounded((builtAt - buildStart) / scanMs)} 倍）；之后 ${AFTER_BUILD_WINDOW_MS} ms 内查询：${describeSamples(samples)}，最慢那次从建好后第 ${rounded(slowestAt)} ms 开始`,
        ANNOTATION_TYPE,
      );
      const firstResultLimitMs =
        folders === FULL_INDEX_FOLDERS
          ? FIRST_RESULT_SCAN_RATIO * scanMs
          : Number.POSITIVE_INFINITY;
      expect(builtAt - buildStart).toBeLessThanOrEqual(firstResultLimitMs);
      expect(Math.max(...samples)).toBeLessThanOrEqual(AFTER_BUILD_SLOWEST_MS);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);
