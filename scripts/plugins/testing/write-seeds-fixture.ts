/**
 * 测试专用（需求 0283）：把整次端到端运行打好的界面系统插件包写成一个种子目录，用测试钥匙签，测试 host 当它是安装包带的插件包。
 * 写法跟发版的 `seeds` 作业、打带种子的测试包是同一个函数（`writeSeedsDirectory`），不另写一份；testkit 不能 import 脚本和
 * host-core，起子进程调它。
 * 用法：`node scripts/plugins/testing/write-seeds-fixture.ts <包清单> --app <软件版本> --sign-key-file <PEM> --out <目录>`；
 * 包清单是 testkit 打包回的 `[{ file, manifestFile }, …]`。
 */
import { createPrivateKey } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { rawPublicKeyOf } from '@openatelier/host-core/release-signing';
import { productManifestSchema } from '@openatelier/protocol';
import { z } from '@openatelier/sdk';
import { runStep } from '../../release/pipeline-environment.ts';
import { type ChosenSeed, writeSeedsDirectory } from '../../release/release-seeds.ts';

const USAGE =
  '用法：node scripts/plugins/testing/write-seeds-fixture.ts <包清单> --app <软件版本> --sign-key-file <PEM> --out <目录>';

const packageListSchema = z.array(z.object({ file: z.string(), manifestFile: z.string() }));

async function chosenSeedOf(packed: { file: string; manifestFile: string }): Promise<ChosenSeed> {
  const manifest = productManifestSchema.parse(
    JSON.parse(await readFile(packed.manifestFile, 'utf8')),
  );
  return { manifest, name: basename(packed.file), bytes: await readFile(packed.file) };
}

await runStep('用测试钥匙写种子目录', async () => {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      app: { type: 'string' },
      'sign-key-file': { type: 'string' },
      out: { type: 'string' },
    },
  });
  const [listFile] = positionals;
  const keyFile = values['sign-key-file'];
  const { app, out } = values;
  if (
    listFile === undefined ||
    positionals.length !== 1 ||
    app === undefined ||
    keyFile === undefined ||
    out === undefined
  ) {
    throw new Error(USAGE);
  }
  const packages = packageListSchema.parse(JSON.parse(await readFile(resolve(listFile), 'utf8')));
  const privateKeyPem = await readFile(resolve(keyFile), 'utf8');
  await writeSeedsDirectory({
    out: resolve(out),
    app,
    packages: await Promise.all(packages.map((packed) => chosenSeedOf(packed))),
    privateKeyPem,
    publicKey: rawPublicKeyOf(createPrivateKey(privateKeyPem)),
  });
});
