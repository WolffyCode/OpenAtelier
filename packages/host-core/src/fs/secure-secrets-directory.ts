import { chmod, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { ensurePrivateDirectory } from './ensure-private-directory.ts';

const PRIVATE_DIRECTORY_MODE = 0o700;
/** 组和其他人的读写执行位：密钥文件上有一位就算别人碰得到。 */
const GROUP_AND_OTHER_BITS = 0o077;
const OCTAL = 8;
const PERMISSION_BITS = 0o777;

/**
 * 密钥目录（需求 0182）：模型密钥这类东西放文件，不进钥匙串（没有苹果开发者身份，每次更新钥匙串都会弹框要密码），
 * 所以靠文件权限保护：目录收成只有自己能进（已经有的也改回 0700）；里面的文件谁写的谁定权限，这里只查，
 * 发现别人也能读写就交给 `warn` 提醒一句，不替插件改。
 * @throws 数据目录不在、没权限时（系统错误原样抛出）
 */
export async function secureSecretsDirectory(
  directory: string,
  warn: (message: string) => void,
): Promise<void> {
  await ensurePrivateDirectory(directory);
  await chmod(directory, PRIVATE_DIRECTORY_MODE);
  const entries = await readdir(directory, { withFileTypes: true });
  for (const entry of entries.filter((item) => item.isFile())) {
    const { mode } = await stat(join(directory, entry.name));
    if ((mode & GROUP_AND_OTHER_BITS) !== 0) {
      const permissions = (mode & PERMISSION_BITS).toString(OCTAL);
      warn(`密钥文件 ${entry.name} 的权限是 ${permissions}，别人也能读写；建议改成 600`);
    }
  }
}
