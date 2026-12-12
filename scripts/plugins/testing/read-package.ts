/** 打包测试用：把一个包拆到临时目录，读回每个文件的文字（需求 0241）。 */
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { unpackPluginPackage } from '@openatelier/host-core/plugin-package';

export async function readPackageFiles(file: string): Promise<Map<string, string>> {
  const staging = mkdtempSync(join(tmpdir(), '读 包-'));
  try {
    const unpacked = await unpackPluginPackage(file, staging);
    if (!unpacked.ok) {
      throw new Error(`拆不开：${JSON.stringify(unpacked.problem)}`);
    }
    const entries = readdirSync(unpacked.directory, {
      recursive: true,
      withFileTypes: true,
    }).filter((entry) => entry.isFile());
    return new Map(
      entries.map((entry) => {
        const path = join(entry.parentPath, entry.name);
        return [
          relative(unpacked.directory, path).split(sep).join('/'),
          readFileSync(path, 'utf8'),
        ];
      }),
    );
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}
