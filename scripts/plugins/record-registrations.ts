/**
 * 在 Node 里把插件跑一遍、记下它登记的东西（需求 0241，设计第 3.3 节）：生成一个入口，把插件的入口和记录器
 * （`record-runtime.ts`）一起按 Node 条件打成一个包——插件、sdk、zod 在同一个包里，记录器认得出插件的契约；页面那份
 * 共享模块的浏览器版（顶层碰 `document` 的依赖）按 Node 条件打就绕开了。在子进程里跑，超过 5 秒杀掉（第三条规矩）。
 */
import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { build } from 'vite';
import type { PluginEntries } from './plugin-directory.ts';
import type { Recording } from './record-runtime.ts';

/** 记录最多跑这么久（设计第 3.3 节第三条规矩）。 */
const RECORD_TIMEOUT_SECONDS = 5;
const MILLISECONDS_PER_SECOND = 1000;
const RECORD_TIMEOUT_MS = RECORD_TIMEOUT_SECONDS * MILLISECONDS_PER_SECOND;

const RUNTIME_FILE = fileURLToPath(new URL('record-runtime.ts', import.meta.url));
const ENTRY_FILE = 'record-entry.ts';
const BUNDLE_FILE = 'record.mjs';
const RESULT_FILE = 'recording.json';
const NODE_PREFIX = 'node:';

const execFileAsync = promisify(execFile);

function loaderOf(path: string | undefined): string {
  return path === undefined ? 'undefined' : `() => import(${JSON.stringify(path)})`;
}

function entrySource(pluginId: string, entries: PluginEntries): string {
  return [
    `import { recordAndWrite } from ${JSON.stringify(RUNTIME_FILE)};`,
    'await recordAndWrite({',
    `  pluginId: ${JSON.stringify(pluginId)},`,
    '  outputFile: process.argv[2],',
    `  page: ${loaderOf(entries.page)},`,
    `  host: ${loaderOf(entries.host)},`,
    `  shared: ${loaderOf(entries.shared)},`,
    '});',
    '',
  ].join('\n');
}

async function buildRecorder(
  plugin: { readonly directory: string; readonly id: string; readonly entries: PluginEntries },
  workDirectory: string,
): Promise<string> {
  const entry = join(workDirectory, ENTRY_FILE);
  writeFileSync(entry, entrySource(plugin.id, plugin.entries));
  await build({
    configFile: false,
    root: plugin.directory,
    mode: 'production',
    logLevel: 'warn',
    ssr: { noExternal: true, target: 'node' },
    build: {
      outDir: workDirectory,
      emptyOutDir: false,
      sourcemap: false,
      minify: false,
      ssr: entry,
      rolldownOptions: {
        external: (id) => id.startsWith(NODE_PREFIX) || builtinModules.includes(id),
        output: { entryFileNames: BUNDLE_FILE, chunkFileNames: 'record-chunks/[name]-[hash].mjs' },
      },
    },
  });
  return join(workDirectory, BUNDLE_FILE);
}

// 结果是记录器自己写的，只核外形
function isRecording(value: unknown): value is Recording {
  return (
    typeof value === 'object' && value !== null && typeof Reflect.get(value, 'ok') === 'boolean'
  );
}

function isTimeout(error: unknown): boolean {
  return error instanceof Error && Reflect.get(error, 'killed') === true;
}

/**
 * 记录一个插件的登记。`workDirectory` 放生成的入口、打出来的包和结果，要是空目录。
 * @throws 打记录用的包失败时（Vite 的错误原样抛出）；子进程超过 {@link RECORD_TIMEOUT_SECONDS} 秒、没交回结果时
 */
export async function recordRegistrations(
  plugin: { readonly directory: string; readonly id: string; readonly entries: PluginEntries },
  workDirectory: string,
): Promise<Recording> {
  mkdirSync(workDirectory, { recursive: true });
  const bundle = await buildRecorder(plugin, workDirectory);
  const resultFile = join(workDirectory, RESULT_FILE);
  try {
    await execFileAsync(process.execPath, [bundle, resultFile], {
      cwd: workDirectory,
      timeout: RECORD_TIMEOUT_MS,
    });
  } catch (error) {
    if (isTimeout(error)) {
      throw new Error(
        `记录登记超过 ${String(RECORD_TIMEOUT_SECONDS)} 秒：登记要在 apply 里同步做完，顶层不能等`,
        { cause: error },
      );
    }
    const stderr = error instanceof Error ? String(Reflect.get(error, 'stderr') ?? '') : '';
    throw new Error(`记录登记的子进程出错：${stderr || String(error)}`, { cause: error });
  }
  const result: unknown = JSON.parse(readFileSync(resultFile, 'utf8'));
  if (!isRecording(result)) {
    throw new Error('记录登记没交回结果');
  }
  return result;
}
