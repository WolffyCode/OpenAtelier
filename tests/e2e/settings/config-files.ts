import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { configPaths } from '@openatelier/sdk';
import type { HostProcess } from '@openatelier/testkit/node';

/** 手改配置文件存盘后，开着的页面 1 秒内跟着变（需求 0050）。 */
export const FILE_CHANGE_WAIT = { timeout: 1000 };

/** 测试 host 数据目录里一类配置的文件，比如 `general`、`appearance`。 */
export function configFileOf(host: Pick<HostProcess, 'home'>, category: string): string {
  return join(host.home, configPaths(category).file);
}

/** 像用户手改那样往测试 host 的数据目录里写一类配置：带注释的、写坏的都原样写进去。 */
export async function writeConfigFile(
  host: Pick<HostProcess, 'home'>,
  category: string,
  text: string,
): Promise<void> {
  await mkdir(dirname(configFileOf(host, category)), { recursive: true });
  await writeFile(configFileOf(host, category), text);
}

/** 读回测试 host 里一类配置文件，按 JSON 解出来：核对设置页真的存进了文件。 */
export async function readConfigFile(host: HostProcess, category: string): Promise<unknown> {
  return JSON.parse(await readFile(configFileOf(host, category), 'utf8'));
}
