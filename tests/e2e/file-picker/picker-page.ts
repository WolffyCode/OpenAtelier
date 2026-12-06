// 文件选择器端到端共用（需求 0035）：每个 worker 起一个真 host，把它接进页面，经测试钩子起选择器、读它的状态
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import { pickResultSchema, z, type PickOptions, type PickResult } from '@openatelier/sdk';
import { startHostProcess, type HostProcess } from '@openatelier/testkit/node';

// 只装示例插件的 host 入口：文件服务是 host-core 自带的，不用起内部引擎（起一次要好几秒），
// 拿选到的目录调 workspaces.open 那一半在主链路验收里（tests/chain）
const HOST_ENTRY = new URL('../../../apps/host/src/testing/example-host.ts', import.meta.url);
/** 起 host 的 `beforeAll` 要等多久：起真实进程要几百毫秒，机器忙时更久。 */
export const HOST_START_TIMEOUT_MS = 30_000;
// 一次建这么多个文件：再多会撞到能同时打开的文件数上限
const FILL_BATCH = 500;
const PICK_RESULT_KEY = 'openatelierPickResult';

// 选择器模型状态里端到端要看的那几项；页面里的状态经序列化传回来，按它解出来
const pickerSnapshotSchema = z.object({
  listing: z.object({ status: z.string(), path: z.string().nullable() }),
  rows: z.array(z.object({ entry: z.object({ name: z.string(), path: z.string() }) })),
  target: z.object({ paths: z.array(z.string()) }),
});

/** 选择器模型状态里端到端要看的那几项。 */
export type PickerSnapshot = z.output<typeof pickerSnapshotSchema>;

/** 起一个真 host 进程：数据目录、HOME 都是临时的，`stop` 时删掉。一个用例文件起一个，在 `beforeAll` 里。 */
export function startPickerHost(): Promise<HostProcess> {
  return startHostProcess({ entry: HOST_ENTRY });
}

/** 在 `directory` 里建 `count` 个空文件 `file-0.txt`、`file-1.txt`……；目录没有就建。 */
export async function fillDirectory(directory: string, count: number): Promise<void> {
  await mkdir(directory, { recursive: true });
  const names = Array.from({ length: count }, (_, index) => `file-${String(index)}.txt`);
  for (let start = 0; start < names.length; start += FILL_BATCH) {
    await Promise.all(
      names.slice(start, start + FILL_BATCH).map((name) => writeFile(join(directory, name), '')),
    );
  }
}

/** 打开测试构建的页面，把 host 接进来，等它在线；返回 host 报的 hostId。 */
export async function connectHost(page: Page, host: HostProcess): Promise<string> {
  await page.goto('/');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  const endpoint = { address: host.url, credential: host.credential, isLocal: true };
  await page.evaluate((given) => globalThis.openatelierTest?.hosts.add(given), endpoint);
  await expect
    .poll(() => page.evaluate(() => globalThis.openatelierTest?.hosts.list()[0]?.state))
    .toBe('online');
  return host.hostId;
}

/** 经测试钩子起选择器，不等它选完：结果放在页面上，用 {@link pickResult} 取。 */
export async function startPick(page: Page, options: PickOptions): Promise<void> {
  await page.evaluate(
    ({ given, key }) => {
      const hook = globalThis.openatelierTest;
      if (hook === undefined) {
        throw new Error('测试钩子没挂上');
      }
      Reflect.set(globalThis, key, hook.filePicker.pick(given));
    },
    { given: options, key: PICK_RESULT_KEY },
  );
}

/** 等 {@link startPick} 起的那次选择的结果。 */
export async function pickResult(page: Page): Promise<PickResult | null> {
  const result: unknown = await page.evaluate(
    (key) => Promise.resolve(Reflect.get(globalThis, key)),
    PICK_RESULT_KEY,
  );
  return pickResultSchema.nullable().parse(result);
}

/** 开着的选择器的状态；没开着时是 `undefined`。 */
export async function pickerState(page: Page): Promise<PickerSnapshot | undefined> {
  const current = await page.evaluate(() => globalThis.openatelierTest?.overlays.current());
  return current === undefined ? undefined : pickerSnapshotSchema.parse(current.state);
}

/** 等选择器把 `path` 这个目录读完（第一页之后的也拉完了）。 */
export async function waitListed(page: Page, path: string): Promise<PickerSnapshot> {
  await expect
    .poll(async () => {
      const listing = (await pickerState(page))?.listing;
      return listing?.status === 'complete' ? listing.path : listing?.status;
    })
    .toBe(path);
  const state = await pickerState(page);
  if (state === undefined) {
    throw new Error('选择器关掉了');
  }
  return state;
}

/** 调开着的选择器的一条命令。 */
export async function dispatchPicker(page: Page, command: string, input: unknown): Promise<void> {
  await page.evaluate(
    (call) => globalThis.openatelierTest?.overlays.dispatch(call.command, call.input),
    { command, input },
  );
}
