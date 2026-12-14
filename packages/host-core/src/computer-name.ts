import { execFile } from 'node:child_process';
import { hostname } from 'node:os';
import { promisify } from 'node:util';

const runFile = promisify(execFile);
const SCUTIL = '/usr/sbin/scutil';
const MAC_PLATFORM = 'darwin';

/**
 * 这台电脑叫什么（需求 0300）：`welcome` 里报给页面，设置左栏写「MacBook Pro 本机」。Mac 上用用户在系统设置里给电脑起的名字
 * （`scutil --get ComputerName`，照 Paseo 的 `host-name.ts`）：内核主机名来自 DHCP、反查 DNS，可能是 `UNKNOWN` 或一串地址；
 * 别的系统用内核主机名。只给界面显示，不写日志、不进诊断信息。
 */
export async function readComputerName(): Promise<string> {
  if (process.platform !== MAC_PLATFORM) {
    return hostname();
  }
  try {
    const { stdout } = await runFile(SCUTIL, ['--get', 'ComputerName']);
    const name = stdout.trim();
    return name === '' ? hostname() : name;
  } catch {
    // 读不到（没设过电脑名时 scutil 报错退出）：名字只给界面看，退回内核主机名，不挡 host 起来
    return hostname();
  }
}
