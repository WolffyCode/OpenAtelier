/**
 * `pnpm plugin:entry (<包> | --manifest <产物清单> --file <附件信息 JSON>) --index <当前总清单> [--published-at <时间>]`
 * （需求 0241，设计第 10.7 节）：生成总清单里一个插件的条目（`minApp` 除外，index 这一步另算），打成一行 JSON。
 * 给包时从包里读产物清单、自己算附件信息；index 重算时只下了小清单，就给 `--manifest` 和 `--file '{"name","size","sha256"}'`。
 * 通道按版本号定（`0.2.0-beta` 是 beta）。
 */
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { MANIFEST_FILE, unpackPluginPackage } from '@openatelier/host-core/plugin-package';
import { productManifestSchema, type ProductManifest } from '@openatelier/protocol';
import { parseVersion, z } from '@openatelier/sdk';
import { runStep } from '../release/pipeline-environment.ts';
import { offeredPluginsOf, pluginEntryDraftOf, type AttachmentInfo } from './entry-draft.ts';

const USAGE =
  '用法：pnpm plugin:entry (<包> | --manifest <产物清单> --file <附件信息 JSON>) --index <当前总清单> [--published-at <时间>]';

const attachmentSchema = z.object({ name: z.string(), size: z.number(), sha256: z.string() });

function readManifest(path: string): ProductManifest {
  return productManifestSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
}

// 给的是包：拆到临时目录读产物清单，附件信息从包本身算
async function fromPackage(
  file: string,
): Promise<{ manifest: ProductManifest; attachment: AttachmentInfo }> {
  const staging = mkdtempSync(join(tmpdir(), 'openatelier-plugin-entry-'));
  try {
    const unpacked = await unpackPluginPackage(file, staging);
    if (!unpacked.ok) {
      throw new Error(`包拆不开：${JSON.stringify(unpacked.problem)}`);
    }
    const manifest = readManifest(join(unpacked.directory, MANIFEST_FILE));
    const attachment = { name: basename(file), size: statSync(file).size, sha256: unpacked.sha256 };
    return { manifest, attachment };
  } finally {
    // 自己建的临时目录
    rmSync(staging, { recursive: true, force: true });
  }
}

// 两种给法只能选一种：只给一个包，或者给 --manifest 加 --file；混着给、多给都是用法错误，不悄悄忽略哪一个
async function sourceOf(
  values: { readonly manifest?: string | undefined; readonly file?: string | undefined },
  positionals: readonly string[],
): Promise<{ manifest: ProductManifest; attachment: AttachmentInfo }> {
  const [packageFile] = positionals;
  const { manifest, file } = values;
  const isPackageOnly = positionals.length === 1 && manifest === undefined && file === undefined;
  if (isPackageOnly && packageFile !== undefined) {
    return fromPackage(resolve(packageFile));
  }
  if (positionals.length > 0 || manifest === undefined || file === undefined) {
    throw new Error(USAGE);
  }
  return {
    manifest: readManifest(resolve(manifest)),
    attachment: attachmentSchema.parse(JSON.parse(file)),
  };
}

await runStep('生成插件条目', async () => {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      manifest: { type: 'string' },
      file: { type: 'string' },
      index: { type: 'string' },
      'published-at': { type: 'string' },
    },
  });
  const source = await sourceOf(values, positionals);
  if (values.index === undefined) {
    throw new Error(USAGE);
  }
  const entry = pluginEntryDraftOf({
    ...source,
    publishedAt: values['published-at'] ?? new Date().toISOString(),
    offered: offeredPluginsOf(
      JSON.parse(readFileSync(resolve(values.index), 'utf8')),
      parseVersion(source.manifest.version).channel,
    ),
  });
  console.log(JSON.stringify(entry));
});
