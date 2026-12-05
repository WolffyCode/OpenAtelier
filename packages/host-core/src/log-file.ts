import { closeSync, openSync, writeSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { Logger, type Context, type Exporter } from 'cordis';

const LOG_FILE_NAME = 'host.log';
const PRIVATE_FILE_MODE = 0o600;

/** 写日志文件的出口；`close` 撤掉出口、关掉文件。 */
export interface LogFile {
  readonly path: string;
  close(): Promise<void>;
}

/**
 * 给 cordis 的 logger 加一个出口：一行一条追加写进 `<目录>/host.log`。host 和插件经 `ctx.logger` 写的都进这里，
 * 不往控制台打（cordis 自带的出口只在内存里留最近的一千条）。
 * 同步写：host 停不下来被强制退出、或者崩掉时，最后几行也已经在文件里；日志量小，同步写不拖慢什么。
 */
export async function exportLogsToFile(root: Context, directory: string): Promise<LogFile> {
  await mkdir(directory, { recursive: true });
  const path = join(directory, LOG_FILE_NAME);
  const descriptor = openSync(path, 'a', PRIVATE_FILE_MODE);
  const exporter: Exporter = {
    colors: false,
    export(message) {
      const time = new Date(message.ts).toISOString();
      const text = Logger.format(exporter, message);
      writeSync(descriptor, `${time} ${message.type} [${message.name}] ${text}\n`);
    },
  };
  const removeExporter = root.logger.exporter(exporter);
  return {
    path,
    async close() {
      await removeExporter();
      closeSync(descriptor);
    },
  };
}
