// host 进程在标准输出上告诉拉起方的那一行：起好了（READY），或者数据目录上已经有 host 在跑（RUNNING）。
// host 的入口写、启动器读，格式只在这里定一次。testkit 不能依赖 apps/host，它读 READY 的那份写在 testkit 里。

/** 起好了：在哪个端口、`hostId` 是什么。 */
interface ReadyLine {
  readonly kind: 'ready';
  readonly hostId: string;
  readonly port: number;
}

/** 数据目录上已经有 host 在跑：它的进程号、版本、是不是安全模式（需求 0267）、端口（还没监听好时是 `null`）。 */
export interface RunningLine {
  readonly kind: 'running';
  readonly pid: number;
  readonly version: string | null;
  readonly isSafeMode: boolean | null;
  readonly port: number | null;
  readonly hostId: string | null;
}

/** host 进程告诉拉起方的那一行。 */
export type LaunchLine = ReadyLine | RunningLine;

const READY_PREFIX = 'READY ';
const RUNNING_PREFIX = 'RUNNING ';

/** 写成一行，末尾带换行。 */
export function formatLaunchLine(line: LaunchLine): string {
  if (line.kind === 'ready') {
    return `${READY_PREFIX}${JSON.stringify({ hostId: line.hostId, port: line.port })}\n`;
  }
  const { pid, version, isSafeMode, port, hostId } = line;
  return `${RUNNING_PREFIX}${JSON.stringify({ pid, version, isSafeMode, port, hostId })}\n`;
}

function isNullable<Value>(
  value: unknown,
  isValue: (candidate: unknown) => candidate is Value,
): value is Value | null {
  return value === null || isValue(value);
}

function isString(value: unknown): value is string {
  return typeof value === 'string';
}

function isBoolean(value: unknown): value is boolean {
  return typeof value === 'boolean';
}

function isNumber(value: unknown): value is number {
  return typeof value === 'number';
}

function fieldsOf(json: string, line: string): object {
  const value: unknown = JSON.parse(json);
  if (typeof value !== 'object' || value === null) {
    throw new Error(`host 打的这一行格式不对：${line}`);
  }
  return value;
}

function readyOf(fields: object, line: string): ReadyLine {
  const hostId: unknown = Reflect.get(fields, 'hostId');
  const port: unknown = Reflect.get(fields, 'port');
  if (!isString(hostId) || !isNumber(port)) {
    throw new Error(`READY 行的格式不对：${line}`);
  }
  return { kind: 'ready', hostId, port };
}

function runningOf(fields: object, line: string): RunningLine {
  const pid: unknown = Reflect.get(fields, 'pid');
  const version: unknown = Reflect.get(fields, 'version');
  const port: unknown = Reflect.get(fields, 'port');
  const hostId: unknown = Reflect.get(fields, 'hostId');
  const isSafeMode: unknown = Reflect.get(fields, 'isSafeMode') ?? null;
  const isValid =
    isNumber(pid) &&
    isNullable(version, isString) &&
    isNullable(isSafeMode, isBoolean) &&
    isNullable(port, isNumber) &&
    isNullable(hostId, isString);
  if (!isValid) {
    throw new Error(`RUNNING 行的格式不对：${line}`);
  }
  return { kind: 'running', pid, version, isSafeMode, port, hostId };
}

/**
 * 读一行：是 READY、RUNNING 就解出来，别的行返回 `undefined`。
 * @throws 是这两种、但后面的内容格式不对时
 */
export function parseLaunchLine(line: string): LaunchLine | undefined {
  if (line.startsWith(READY_PREFIX)) {
    return readyOf(fieldsOf(line.slice(READY_PREFIX.length), line), line);
  }
  if (line.startsWith(RUNNING_PREFIX)) {
    return runningOf(fieldsOf(line.slice(RUNNING_PREFIX.length), line), line);
  }
  return undefined;
}
