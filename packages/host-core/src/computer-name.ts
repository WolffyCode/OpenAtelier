import { execFile } from 'node:child_process';
import { hostname } from 'node:os';
import { promisify } from 'node:util';

const runFile = promisify(execFile);
const SCUTIL = '/usr/sbin/scutil';
const MAC_PLATFORM = 'darwin';
// host 起来要等它：读不完就不等了（0300 一审 S1）
const READ_TIMEOUT_MS = 1000;

/** 读这台电脑名字的一种办法；`signal` 到点就不要了。 */
export type ComputerNameReader = (signal: AbortSignal) => Promise<string>;

// Mac 上用户在系统设置里给电脑起的名字；到点 execFile 自己杀掉 scutil
const readMacName: ComputerNameReader = async (signal) => {
  const { stdout } = await runFile(SCUTIL, ['--get', 'ComputerName'], { signal });
  return stdout;
};

const readKernelName: ComputerNameReader = () => Promise.resolve(hostname());

// 读的一方不理 signal 也不等它
function whenAborted(signal: AbortSignal): Promise<never> {
  return new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(new Error('读机器名超时')), { once: true });
  });
}

/**
 * 这台电脑叫什么（需求 0300）：`welcome` 里报给页面，设置左栏写「MacBook Pro 本机」。Mac 上用用户在系统设置里给电脑起的名字
 * （`scutil --get ComputerName`，照内部引擎的做法）：内核主机名来自 DHCP、反查 DNS，可能是 `UNKNOWN` 或一串地址；
 * 别的系统用内核主机名。读超过 1 秒、读不到、读出空的都退回内核主机名，不挡 host 起来。只给界面显示，不写日志、不进诊断信息。
 * 只有测试换 `read` 和 `timeoutMs`。
 */
export async function readComputerName(
  read: ComputerNameReader = process.platform === MAC_PLATFORM ? readMacName : readKernelName,
  timeoutMs: number = READ_TIMEOUT_MS,
): Promise<string> {
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    const name = (await Promise.race([read(signal), whenAborted(signal)])).trim();
    return name === '' ? hostname() : name;
  } catch {
    // 超时、scutil 报错（没设过电脑名时就报错退出）：名字只给界面看，退回内核主机名
    return hostname();
  }
}
