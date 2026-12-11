/**
 * 测试专用（需求 0242）：把一个插件目录的后台部分（`host.js`、`shared.js`）现构建好，直接放进数据目录的插件仓、记成装着。
 * 前端部分不放：测试构建的页面里编着夹具的前端部分。K3 加、K6 删，换成 packPluginFixture（见 host-core 的
 * `install-fixture.ts`）。testkit 的 `installPluginFixture` 起子进程调它（testkit 不能 import 脚本）。
 * 用法：`node scripts/plugins/testing/install-fixture.ts <插件目录> --home <数据目录>`，打出一行 `{ id, version }`。
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { installFixture } from '@openatelier/host-core/install-fixture';
import type { PluginPart } from '@openatelier/protocol';
import { z } from '@openatelier/sdk';
import { runStep } from '../../release/pipeline-environment.ts';
import { buildPluginParts } from '../build-plugin.ts';
import { readPluginDirectory } from '../plugin-directory.ts';

const USAGE = '用法：node scripts/plugins/testing/install-fixture.ts <插件目录> --home <数据目录>';

await runStep('把测试插件放进插件仓', async () => {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { home: { type: 'string' } },
  });
  const [directory] = positionals;
  if (directory === undefined || positionals.length !== 1 || values.home === undefined) {
    throw new Error(USAGE);
  }
  const plugin = readPluginDirectory(resolve(directory));
  const { host, shared } = plugin.entries;
  const parts: PluginPart[] = [
    ...(host === undefined ? [] : ['host' as const]),
    ...(shared === undefined ? [] : ['shared' as const]),
  ];
  if (parts.length === 0) {
    throw new Error(`${directory} 没有后台部分，也没有 shared，不用放进插件仓`);
  }
  const workDirectory = mkdtempSync(join(tmpdir(), 'openatelier-fixture-build-'));
  try {
    const entries = {
      ...(host === undefined ? {} : { host }),
      ...(shared === undefined ? {} : { shared }),
    };
    const built = await buildPluginParts({ directory: plugin.directory, entries }, workDirectory);
    const version = await installFixture(resolve(values.home), {
      rawManifest: plugin.rawManifest,
      files: built.files,
      parts,
    });
    const { id } = z.object({ id: z.string() }).parse(plugin.rawManifest);
    console.log(JSON.stringify({ id, version }));
  } finally {
    // 构建用的临时目录，不是用户的东西
    rmSync(workDirectory, { recursive: true, force: true });
  }
});
