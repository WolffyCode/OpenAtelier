/**
 * 测试专用（需求 0252）：把打好的插件包放进数据目录的插件仓、记成装着（不走「装」，K9 才有）。testkit 的 `plugin-fixtures.ts`
 * 先经 `pack-fixture.ts` 打包、再起子进程调它（testkit 不能 import host-core）。
 * 用法：`node scripts/plugins/testing/place-package.ts <插件包> --home <数据目录> [--origin local|market]`，打出一行
 * `{ id, version }`。
 */
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { placePluginPackage } from '@openatelier/host-core/place-package';
import { z } from '@openatelier/sdk';
import { runStep } from '../../release/pipeline-environment.ts';

const USAGE =
  '用法：node scripts/plugins/testing/place-package.ts <插件包> --home <数据目录> [--origin local|market]';

// 测试放进插件仓的包只有这两种来源：签了名的系统、官方插件夹具算市场来的，没签名的夹具算本地导入
const PLACED_ORIGIN = z.enum(['local', 'market']);

await runStep('把测试插件包放进插件仓', async () => {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { home: { type: 'string' }, origin: { type: 'string' } },
  });
  const [packageFile] = positionals;
  if (packageFile === undefined || positionals.length !== 1 || values.home === undefined) {
    throw new Error(USAGE);
  }
  const options = values.origin === undefined ? {} : { origin: PLACED_ORIGIN.parse(values.origin) };
  const placed = await placePluginPackage(resolve(values.home), resolve(packageFile), options);
  console.log(JSON.stringify(placed));
});
