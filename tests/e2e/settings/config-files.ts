import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { HostProcess } from '@openatelier/testkit/node';

/** 测试 host 数据目录里一类配置的文件，比如 `general`、`appearance`。 */
export function configFileOf(host: HostProcess, category: string): string {
  return join(host.home, 'config', `${category}.json`);
}

/** 像用户手改那样往测试 host 的数据目录里写一类配置：带注释的、写坏的都原样写进去。 */
export async function writeConfigFile(
  host: HostProcess,
  category: string,
  text: string,
): Promise<void> {
  await mkdir(join(host.home, 'config'), { recursive: true });
  await writeFile(configFileOf(host, category), text);
}
