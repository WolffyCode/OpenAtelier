/**
 * 安装包带的插件包（需求 0268）：`package:app --seeds <目录>` 把流水线 `seeds` 作业交来的种子目录原样拷进应用包的
 * `Contents/Resources/app/plugins/`。打包这一步只拷字节、核 sha256，不跑插件代码，也碰不到清单私钥（签名在 `seeds` 作业）。
 */
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { SEEDS_FILE, SEEDS_SIGNATURE_FILE, type Seeds, seedsSchema } from '@openatelier/protocol';

function parseSeeds(bytes: Buffer, file: string): Seeds {
  let json: unknown;
  try {
    json = JSON.parse(bytes.toString('utf8'));
  } catch {
    throw new Error(`${file} 不是 JSON`);
  }
  const parsed = seedsSchema.safeParse(json);
  if (!parsed.success) {
    throw new Error(`${file} 不是种子清单的格式：${parsed.error.message}`);
  }
  return parsed.data;
}

// 每个包都在、字节数和 sha256 跟清单写的一样：签名只签了清单，包是不是那个包靠这一步
function assertPackagesMatch(from: string, seeds: Seeds): void {
  for (const { id, version, file } of seeds.plugins) {
    const path = join(from, file.name);
    if (!existsSync(path)) {
      throw new Error(`种子目录里没有 ${id} ${version} 的包 ${file.name}`);
    }
    const bytes = readFileSync(path);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const isSame = statSync(path).size === file.size && sha256 === file.sha256;
    if (!isSame) {
      throw new Error(`${file.name} 跟种子清单写的对不上（字节数或 sha256）`);
    }
  }
}

/**
 * 核过以后把种子拷到 `to`：种子清单写的是这一版软件（`appVersion`）、签名文件在、每个包的字节数和 sha256 跟清单一样。只拷
 * 清单、签名和清单列的包，目录里别的文件不拷。签名对不对由打包检查用 `app.json` 的清单公钥核（跟 host 一份核法）。回种子清单。
 * @throws 哪一条不对、拷不过去时
 */
export function stageSeeds(input: {
  readonly from: string;
  readonly to: string;
  readonly appVersion: string;
}): Seeds {
  const { from, to } = input;
  const seedsFile = join(from, SEEDS_FILE);
  if (!existsSync(seedsFile) || !existsSync(join(from, SEEDS_SIGNATURE_FILE))) {
    throw new Error(`${from} 里要有 ${SEEDS_FILE} 和 ${SEEDS_SIGNATURE_FILE}`);
  }
  const seeds = parseSeeds(readFileSync(seedsFile), seedsFile);
  if (seeds.app !== input.appVersion) {
    throw new Error(`种子清单是给 ${seeds.app} 的，这次打的是 ${input.appVersion}`);
  }
  assertPackagesMatch(from, seeds);
  mkdirSync(to, { recursive: true });
  const names = [SEEDS_FILE, SEEDS_SIGNATURE_FILE, ...seeds.plugins.map(({ file }) => file.name)];
  for (const name of names) {
    copyFileSync(join(from, name), join(to, name));
  }
  return seeds;
}
